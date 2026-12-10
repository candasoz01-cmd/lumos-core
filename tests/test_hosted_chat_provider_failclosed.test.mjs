import assert from "node:assert/strict";
import test from "node:test";
import handler from "../api/bridge/chat.js";
import mobileHandler from "../api/mobile/chat.js";
import healthHandler from "../api/bridge/health.js";
import statusHandler from "../api/bridge/status.js";
import readinessHandler from "../api/auth/readiness.js";
import { OPENAI_HOSTED_MODEL } from "../api/_lib/hosted_lumos.js";
import { sealSession } from "../api/_lib/lumos_session.js";

// Ç-1 / PROVIDER-FALLBACK-FAILCLOSED: OpenAI hatasında başka sağlayıcıya otomatik geçiş yoktur.
// Tüm sağlayıcı ve hafıza çağrıları taklit edilir; gerçek ağ çağrısı yapılmaz.

const AUTH_SECRET = "test-only-secret-32-characters-minimum";
const MEMORY_URL = "https://memory.example.test/lookup";
const ENV_KEYS = [
  "OPENAI_API_KEY",
  "LUMOS_GOOGLE_GEMINI_API_KEY",
  "LUMOS_AUTH_STATE_SECRET",
  "LUMOS_ID_SECRET",
  "LUMOS_GOOGLE_WEB_CLIENT_ID",
  "LUMOS_GOOGLE_WEB_CLIENT_SECRET",
  "LUMOS_MEMORY_LOOKUP_URL",
  "LUMOS_MEMORY_SERVICE_TOKEN",
  "BRIDGE_UPSTREAM_URL",
  "KANDO_BRIDGE_SECRET",
  "LUMOS_AXIOM_TOKEN",
  "LUMOS_AXIOM_DATASET",
  "SENTRY_DSN",
];
const OPENAI_ONLY = { OPENAI_API_KEY: "test-only-openai-key" };
const GEMINI_ONLY = { LUMOS_GOOGLE_GEMINI_API_KEY: "test-only-google-key" };
const BOTH = { ...OPENAI_ONLY, ...GEMINI_ONLY };

const isOpenAI = (url) => String(url).includes("api.openai.com");
const isGoogle = (url) => String(url).includes("generativelanguage.googleapis.com");

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
    end(payload) {
      this.body = payload;
      return this;
    },
  };
}

function userClaims() {
  return {
    sid: "session-one",
    sub: "google-subject-one",
    provider: "google_web",
    name: "Ada Lovelace",
    email: "ada@example.test",
    package: "base",
    exp: Math.floor(Date.now() / 1000) + 60,
  };
}

async function withEnv(env, fn) {
  const saved = {};
  for (const key of new Set([...ENV_KEYS, ...Object.keys(env)])) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.LUMOS_AUTH_STATE_SECRET = AUTH_SECRET;
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const openaiOk = async () => ({
  ok: true,
  async json() {
    return { output: [{ content: [{ type: "output_text", text: "Merhaba!" }] }] };
  },
});
const openaiHttp = (status, payload = {}) => async () => ({
  ok: false,
  status,
  async json() {
    return payload;
  },
});

async function runChat({
  env = BOTH,
  openai = openaiOk,
  memory = null,
  body = { message: "Merhaba" },
  entry = handler,
  bearer = false,
} = {}) {
  return withEnv(env, async () => {
    if (memory) {
      process.env.LUMOS_MEMORY_LOOKUP_URL = MEMORY_URL;
      process.env.LUMOS_MEMORY_SERVICE_TOKEN = "test-only-memory-token";
    }
    const sealed = sealSession(userClaims());
    const originalFetch = globalThis.fetch;
    const urls = [];
    const openaiInits = [];
    globalThis.fetch = async (url, init) => {
      urls.push(String(url));
      if (String(url) === MEMORY_URL) {
        return {
          ok: true,
          async json() {
            return memory;
          },
        };
      }
      if (isOpenAI(url)) {
        openaiInits.push(init);
        return openai(url, init);
      }
      if (isGoogle(url)) {
        // Fail-closed bozulursa yedek yanıt dönsün ki test 200 ile açıkça kırılsın.
        return {
          ok: true,
          async json() {
            return { candidates: [{ content: { parts: [{ text: "Yedek yanıt" }] } }] };
          },
        };
      }
      throw new Error("unexpected_fetch");
    };
    const req = {
      method: "POST",
      headers: bearer ? { authorization: `Bearer ${sealed}` } : { cookie: `lumos_session=${sealed}` },
      body,
    };
    const res = makeRes();
    try {
      await entry(req, res);
    } finally {
      globalThis.fetch = originalFetch;
    }
    return { res, urls, openaiInits, providerCalls: urls.filter((u) => isOpenAI(u) || isGoogle(u)).length };
  });
}

function assertFailClosed(result, status, error) {
  assert.equal(result.res.statusCode, status);
  assert.deepEqual(result.res.payload, { error, errorKind: "model_error" });
  assert.equal(result.urls.some(isGoogle), false, "Google/Gemini çağrılmamalı");
  // Hata yanıtında sağlayıcı, model veya gizli bilgi yok.
  assert.doesNotMatch(JSON.stringify(result.res.payload), /openai|gpt|gemini|google|quota|key|private|test-only/i);
}

const unavailable = (result) => assertFailClosed(result, 502, "model_unavailable");

test("pozitif kontrol: tek OpenAI çağrısı başarılı sonuç verir", async () => {
  const result = await runChat({ env: BOTH });
  assert.equal(result.res.statusCode, 200);
  assert.equal(result.res.payload.reply, "Merhaba!");
  assert.equal(result.res.payload.mode, "hosted_chat");
  assert.equal("provider" in result.res.payload, false);
  assert.equal("model" in result.res.payload, false);
  assert.equal(result.urls.length, 1);
  assert.equal(result.providerCalls, 1);
  assert.equal(isOpenAI(result.urls[0]), true);
});

// N1
for (const status of [400, 401, 403, 404, 500, 503]) {
  test(`N1: OpenAI HTTP ${status} → 502, yedek yok`, async () => {
    const result = await runChat({ openai: openaiHttp(status) });
    unavailable(result);
    assert.equal(result.urls.length, 1);
  });
}

test("N2: OpenAI HTTP 429 → 502", async () => {
  unavailable(await runChat({ openai: openaiHttp(429) }));
});

test("N3: kota kaynaklı 429 → 502, upstream metni yanıta sızmaz", async () => {
  const result = await runChat({
    openai: openaiHttp(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota" } }),
  });
  unavailable(result);
});

test("N4: fetch istisnası → 502", async () => {
  unavailable(
    await runChat({
      openai: async () => {
        throw new Error("network down");
      },
    }),
  );
});

test("N5: AbortError → 502", async () => {
  unavailable(
    await runChat({
      openai: async () => {
        throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
      },
    }),
  );
});

test("N6: boş veya bozuk HTTP 200 yanıtı → 502", async () => {
  const bodies = [
    async () => ({ ok: true, async json() { return {}; } }),
    async () => ({ ok: true, async json() { return { output: [] }; } }),
    async () => ({ ok: true, async json() { return { output: [{ content: [{ type: "output_text", text: "   " }] }] }; } }),
    async () => ({ ok: true, async json() { return { output: "bozuk" }; } }),
    async () => ({ ok: true, async json() { throw new SyntaxError("Unexpected token"); } }),
  ];
  for (const openai of bodies) unavailable(await runChat({ openai }));
});

test("N7: yalnız Gemini yapılandırılmış → 503, sıfır sağlayıcı çağrısı", async () => {
  const result = await runChat({ env: GEMINI_ONLY });
  assertFailClosed(result, 503, "model_unconfigured");
  assert.equal(result.providerCalls, 0);
  assert.equal(result.urls.length, 0);
});

test("N7b: hiçbir anahtar yok → 503, sıfır sağlayıcı çağrısı", async () => {
  const result = await runChat({ env: {} });
  assertFailClosed(result, 503, "model_unconfigured");
  assert.equal(result.providerCalls, 0);
});

test("N8: hafıza onayı + OpenAI hatası → 502", async () => {
  const result = await runChat({
    memory: { consent: true, memories: ["İzinli tercih"] },
    openai: openaiHttp(500),
  });
  unavailable(result);
  assert.equal(result.urls.includes(MEMORY_URL), true, "hafıza servisi sorgulanmış olmalı");
  assert.equal(result.providerCalls, 1);
});

test("N9: hafıza reddi + OpenAI başarısı → 200, hafıza modele gitmez", async () => {
  const result = await runChat({ memory: { consent: false, memories: ["Kullanılmamalı-hafıza"] } });
  assert.equal(result.res.statusCode, 200);
  assert.equal(result.res.payload.reply, "Merhaba!");
  assert.equal(String(result.openaiInits[0].body).includes("Kullanılmamalı-hafıza"), false);
  assert.equal(result.providerCalls, 1);
});

test("N10: görsel + OpenAI hatası → 502", async () => {
  const result = await runChat({
    body: { message: "Bu görüntü ne?", imageData: "aGVsbG8=", photoType: "image/png" },
    openai: openaiHttp(500),
  });
  unavailable(result);
  assert.equal(String(result.openaiInits[0].body).includes("input_image"), true, "görsel OpenAI isteğine girmiş olmalı");
});

test("N11: mobil giriş, N1/N5/N7 davranışında web ile aynı", async () => {
  const cases = [
    { name: "N1", options: { openai: openaiHttp(500) } },
    {
      name: "N5",
      options: {
        openai: async () => {
          throw Object.assign(new Error("aborted"), { name: "AbortError" });
        },
      },
    },
    { name: "N7", options: { env: GEMINI_ONLY } },
  ];
  for (const { name, options } of cases) {
    const web = await runChat(options);
    const mobile = await runChat({ ...options, entry: mobileHandler, bearer: true });
    assert.equal(mobile.res.statusCode, web.res.statusCode, `${name} durum kodu`);
    assert.deepEqual(mobile.res.payload, web.res.payload, `${name} yanıt gövdesi`);
    assert.equal(mobile.urls.some(isGoogle), false, `${name} Google çağrısı`);
    assert.equal(mobile.providerCalls, web.providerCalls, `${name} sağlayıcı çağrı sayısı`);
  }
});

test("N12: istemciden gelen fallback/provider alanları yok sayılır", async () => {
  const forged = {
    message: "Merhaba",
    provider: "google",
    model: "gemini-2.5-flash",
    fallback: true,
    allowFallback: true,
    fallbackProvider: "google",
    forceProvider: "google",
  };
  const failing = await runChat({ body: forged, openai: openaiHttp(500) });
  unavailable(failing);
  const ok = await runChat({ body: forged });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.urls.some(isGoogle), false);
  assert.equal(JSON.parse(ok.openaiInits[0].body).model, OPENAI_HOSTED_MODEL);
});

async function readiness(env, handlerFn, { session = true } = {}) {
  return withEnv(env, async () => {
    const headers = session ? { cookie: `lumos_session=${sealSession(userClaims())}` } : {};
    const res = makeRes();
    await handlerFn({ method: "GET", headers }, res);
    return res;
  });
}

test("N13: health/status/readiness yalnız Gemini yapılandırıldığında hazır göstermez", async () => {
  const health = await readiness(GEMINI_ONLY, healthHandler);
  assert.equal(health.statusCode, 503);
  assert.equal(health.payload.status, "unconfigured");
  assert.equal(health.payload.llm, false);

  const status = await readiness(GEMINI_ONLY, statusHandler);
  assert.equal(status.statusCode, 503);
  assert.equal(status.payload.health, "unconfigured");
  assert.equal(status.payload.chat, "unconfigured");

  const panel = await readiness(
    {
      ...GEMINI_ONLY,
      LUMOS_GOOGLE_WEB_CLIENT_ID: "test-client",
      LUMOS_GOOGLE_WEB_CLIENT_SECRET: "test-only-client-secret",
      LUMOS_ID_SECRET: "test-only-identity-secret-32-characters",
    },
    readinessHandler,
    { session: false },
  );
  const readinessBody = JSON.parse(panel.body);
  assert.equal(readinessBody.has_model_key, false);
  assert.equal(readinessBody.panel_configured, false);
});

test("N13b: OpenAI yapılandırılınca health/status/readiness hazır gösterir", async () => {
  const health = await readiness(OPENAI_ONLY, healthHandler);
  assert.equal(health.statusCode, 200);
  assert.equal(health.payload.status, "ok");

  const status = await readiness(OPENAI_ONLY, statusHandler);
  assert.equal(status.statusCode, 200);
  assert.equal(status.payload.chat, "ready");

  const panel = await readiness(
    {
      ...OPENAI_ONLY,
      LUMOS_GOOGLE_WEB_CLIENT_ID: "test-client",
      LUMOS_GOOGLE_WEB_CLIENT_SECRET: "test-only-client-secret",
      LUMOS_ID_SECRET: "test-only-identity-secret-32-characters",
    },
    readinessHandler,
    { session: false },
  );
  assert.equal(JSON.parse(panel.body).has_model_key, true);
});

// N14 uygulanamaz: #970 main'de yok (bağımlılık yok). Geçti sayılmaz; atlandı olarak görünür.
test("N14: #970 bağımlılığı", { skip: "BLOCKED: #970 main'de yok; geçti sayılmaz" }, () => {});
