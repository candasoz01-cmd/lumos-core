import importlib.util
import pathlib
import unittest

worker = pathlib.Path(__file__).parents[1] / "Sources/Lumos/Resources/local_voice.py"
spec = importlib.util.spec_from_file_location("local_voice", worker)
voice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voice)


class QuestionSelectionTests(unittest.TestCase):
    def test_irrelevant_prefix_is_not_selected(self):
        text = "Benim adım Deniz, bugün mavi bir defter aldım, 12 ile 8'in toplamı kaçtır."
        self.assertEqual(voice.suggest_question(text), "12 ile 8'in toplamı kaçtır.")

    def test_unseen_numbers_and_operation(self):
        self.assertEqual(voice.suggest_question("Kuşlar ötüyor. 73 eksi 19 kaç eder?"), "73 eksi 19 kaç eder?")

    def test_spoken_numbers(self):
        self.assertEqual(voice.suggest_question("Yedi ile beşin çarpımı nedir?"), "Yedi ile beşin çarpımı nedir?")

    def test_two_arithmetic_questions_require_selection(self):
        self.assertEqual(voice.suggest_question("3 artı 5 kaç eder? 8 eksi 4 kaç eder?"), "")

    def test_other_question_also_makes_selection_ambiguous(self):
        self.assertEqual(voice.suggest_question("Deniz nerede? 3 artı 5 kaç eder?"), "")

    def test_context_dependent_question_requires_selection(self):
        self.assertEqual(voice.suggest_question("Bir elma beş lira. Bunlardan üç tane kaç lira?"), "")

    def test_general_turkish_question_without_question_mark(self):
        self.assertEqual(voice.suggest_question("Bugün sarı bir defter aldım. Türkiye’nin başkenti neresidir."), "Türkiye’nin başkenti neresidir.")

    def test_general_turkish_question_with_stt_comma(self):
        self.assertEqual(voice.suggest_question("Bugün sarı bir defter aldım, Türkiye'nin başkenti neresidir?"), "Türkiye'nin başkenti neresidir?")

    def test_different_general_question(self):
        self.assertEqual(voice.suggest_question("Kuşlar ötüyor. Fotosentez nasıl gerçekleşir?"), "Fotosentez nasıl gerçekleşir?")

    def test_two_general_questions(self):
        self.assertEqual(voice.suggest_question("Türkiye'nin başkenti neresidir? Fotosentez nedir?"), "")

    def test_implicit_subject_is_not_assumed(self):
        self.assertEqual(voice.suggest_question("Türkiye hakkında konuşalım. Başkent neresidir?"), "")

    def test_no_question_does_not_select_transcript(self):
        self.assertEqual(voice.suggest_question("Adım Deniz. Bugün hava güzel."), "")

    def test_named_premise_not_stripped(self):
        self.assertEqual(voice.suggest_question("Deniz için 3 artı 5 kaç eder?"), "")


if __name__ == "__main__":
    unittest.main()
