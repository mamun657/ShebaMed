import { z } from "zod";
import { requestedTestNames } from "./medical";

export const MAX_CONVERSATION_TURNS = 8;
export const MAX_CONVERSATION_TURN_CHARS = 1000;

export const conversationTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().trim().min(1).max(MAX_CONVERSATION_TURN_CHARS),
});

export type ConversationTurn = z.infer<typeof conversationTurnSchema>;

export function boundConversationHistory(turns: ConversationTurn[]) {
  return turns
    .slice(-MAX_CONVERSATION_TURNS)
    .map(({ role, text }) => ({
      role,
      text: text.slice(0, MAX_CONVERSATION_TURN_CHARS),
    }));
}

const followUpReference =
  /\b(it|that|those|these|them|same|previous|earlier|newer|latest|first|second|compare|compared|difference|change|trend|what about|why|how so|and then|its|this)\b|(?:এটা|ওটা|সেটা|আগেরটা|নতুনটা|এগুল[োি]|ওগুল[োি]|তার মানে|তুলনা|পার্থক্য|পরিবর্তন|কেন|তারপর|কোনটা)|\b(?:eta|ota|ager ta|notun ta|egula|ogula|tar mane|tulona|parthokko|poriborton|konta|koro|dekhao|bolo|koto|chilo)\b/iu;

export function isFollowUpQuestion(question: string) {
  return followUpReference.test(question.trim());
}

export function contextualQuestion(
  question: string,
  history: ConversationTurn[],
) {
  if (
    !history.length ||
    !isFollowUpQuestion(question) ||
    requestedTestNames(question).length > 0
  )
    return question;
  const context = history
    .slice(-8)
    .map(({ role, text }) => `${role}: ${text}`)
    .join("\n");
  return `${question}\n\nRecent conversation context for resolving references only (not medical evidence):\n${context}`;
}

const banglishLanguageSignals = new Set([
  "ami", "amar", "amake", "amra", "amader", "apni", "apnar", "tumi",
  "tomar", "eta", "eita", "ota", "oita", "ager", "notun", "ta",
  "tar", "koto", "ki", "koro", "korbo", "dekhao", "bolo", "chilo",
  "ache", "nai", "hoy", "hobe", "kivabe", "keno", "sathe", "jonno",
  "tulona", "parthokko", "poriborton", "reportta", "matha", "betha",
  "bhalo", "valo", "achi", "hoche", "korche", "kortese", "lagche",
  "lagse", "shorir", "jhor", "bomi", "ghum", "khawa", "khaisi",
  "shash", "koshto", "kharap", "kom", "beshi", "daktar", "khabo",
  "khaobo", "khaoa", "khaowa", "fol", "pani", "oshudh", "osudh",
  "karon", "mane", "shasthokor", "pushti", "upokar",
]);
const strongBanglishSignals = new Set([
  "ami", "amar", "amake", "apni", "apnar", "koro", "dekhao", "koto",
  "chilo", "matha", "betha", "bhalo", "valo", "achi", "hoche",
  "korche", "kortese", "lagche", "lagse", "shorir", "jhor", "bomi",
  "ghum", "khawa", "khaisi",   "shash", "koshto", "kharap", "daktar", "khabo", "khaobo", "khaoa",
  "khaowa", "fol", "pani", "oshudh", "osudh",
]);

export function detectAnswerLanguage(text: string): "English" | "Bangla" {
  if (/[\u0980-\u09FF]/u.test(text)) return "Bangla";
  const words = text.toLowerCase().match(/\b[\p{L}\p{M}]+\b/gu) ?? [];
  const matches = words.filter((word) => banglishLanguageSignals.has(word)).length;
  return matches >= 2 || words.some((word) => strongBanglishSignals.has(word))
    ? "Bangla"
    : "English";
}

const englishLanguageSignals = new Set([
  "i", "me", "my", "you", "your", "we", "they", "the", "is", "are",
  "was", "were", "have", "has", "had", "feel", "feeling",
  "please", "because", "with", "without", "not", "don't", "cannot",
]);

function hasMeaningfulLanguageEvidence(text: string) {
  if (/[\u0980-\u09FF]/u.test(text)) return true;
  const words = text.toLowerCase().match(/\b[\p{L}\p{M}]+\b/gu) ?? [];
  if (words.some((word) => strongBanglishSignals.has(word))) return true;
  return words.length >= 3 || words.some((word) => englishLanguageSignals.has(word));
}

export function resolveAnswerLanguage(
  text: string,
  history: ConversationTurn[],
  languageSetting: string,
): "English" | "Bangla" {
  if (languageSetting === "English" || languageSetting === "Bangla")
    return languageSetting;
  if (hasMeaningfulLanguageEvidence(text)) return detectAnswerLanguage(text);

  const previousMeaningfulUserTurn = [...history]
    .reverse()
    .find((turn) => turn.role === "user" && hasMeaningfulLanguageEvidence(turn.text));
  return previousMeaningfulUserTurn
    ? detectAnswerLanguage(previousMeaningfulUserTurn.text)
    : detectAnswerLanguage(text);
}
