import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  LLM_PROVIDER: z.enum(["openai", "gemini", "groq"]).default("gemini"),
  LLM_FALLBACK_PROVIDER: z.enum(["groq", "openai", "none"]).default("none"),
  OPENAI_API_KEY: z.string(),
  GEMINI_API_KEY: z.string(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().trim().min(1).default("openai/gpt-oss-20b"),
  STT_PROVIDER: z.enum(["sarvam", "deepgram"]),
  TTS_PROVIDER: z.enum(["sarvam", "elevenlabs"]),
  SARVAM_API_KEY: z.string().optional(),
  DEEPGRAM_API_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  VOICE_PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().optional(),
  CORS_ORIGIN: z.string().url(),
  BANK_INTERNAL_SECRET: z.string().min(1),
  ANALYTICS_TOKEN: z.string().min(1),
  ABSTENTION_THRESHOLD: z.coerce.number().min(0).max(1).optional()
});

export const env = envSchema.parse(process.env);
export type Environment = z.infer<typeof envSchema>;
