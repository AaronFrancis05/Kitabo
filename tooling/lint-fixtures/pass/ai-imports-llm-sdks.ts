// @lint-path: packages/ai/src/anthropic-llm.ts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import Groq from "groq-sdk";
export const x = [Anthropic, zodOutputFormat, Groq];
