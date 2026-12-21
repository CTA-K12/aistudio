/**
 * One place that decides how the web app reaches Gemini, first match wins:
 *
 * 1. `GOOGLE_VERTEX_AUTH=adc`: Vertex AI with Google Application Default
 *    Credentials, normally a service-account key file named by
 *    `GOOGLE_APPLICATION_CREDENTIALS`. For deployments not on AWS (on-prem
 *    Kubernetes), where the AWS-based WIF below cannot run.
 * 2. Deployed on ECS: Vertex AI with keyless WIF auth
 *    (lib/ai/google-vertex-wif.ts, psd401/psd-gcp-infra vertex-ai.tf),
 *    standard 14.
 * 3. The Gemini API key in the GOOGLE_API_KEY settings row, only where no
 *    Vertex auth is configured.
 */
import { createGoogleGenerativeAI, type GoogleGenerativeAIProvider } from '@ai-sdk/google';
import { createVertex, type GoogleVertexProvider } from '@ai-sdk/google-vertex';
import type { GoogleGenAIOptions } from '@google/genai';
import { Settings } from '@/lib/settings-manager';
import { ErrorFactories } from '@/lib/error-utils';
import type { GoogleAuthOptions } from 'google-auth-library';
import {
  VERTEX_CLOUD_PLATFORM_SCOPE,
  getVertexWifAuthClient,
  readVertexWifConfig,
} from '@/lib/ai/google-vertex-wif';

/**
 * Chat and image models. The Gemini 3.x previews and the Nano Banana image
 * models are served only from the global endpoint.
 */
export const VERTEX_GEMINI_LOCATION = 'global';

/** Gemini Live is not served from global; `us` is the US multi-region. */
export const VERTEX_LIVE_LOCATION = 'us';

export type GoogleModelProvider = GoogleGenerativeAIProvider | GoogleVertexProvider;

/**
 * `GOOGLE_VERTEX_AUTH=adc` mode. Returns null when the mode is not selected;
 * throws when it is selected without a project, so a half-configured deploy
 * fails closed instead of falling back to the API key.
 */
export function readVertexAdcConfig(
  env: Record<string, string | undefined> = process.env
): { projectId: string } | null {
  if ((env.GOOGLE_VERTEX_AUTH ?? '').trim().toLowerCase() !== 'adc') return null;
  const projectId = env.GOOGLE_VERTEX_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error('GOOGLE_VERTEX_AUTH=adc requires GOOGLE_VERTEX_PROJECT_ID');
  }
  return { projectId };
}

interface VertexAuth {
  project: string;
  googleAuthOptions: GoogleAuthOptions;
}

/** Vertex project and credentials, or null when Gemini should use the API key. */
function resolveVertexAuth(): VertexAuth | null {
  const adc = readVertexAdcConfig();
  if (adc) {
    return { project: adc.projectId, googleAuthOptions: { scopes: [VERTEX_CLOUD_PLATFORM_SCOPE] } };
  }
  const wif = readVertexWifConfig();
  if (wif) {
    return { project: wif.projectId, googleAuthOptions: { authClient: getVertexWifAuthClient(wif) } };
  }
  return null;
}

/**
 * True when Gemini can be called: Vertex auth is configured, or the API key is
 * set. Throws when Vertex is only partly configured.
 */
export async function isGoogleConfigured(): Promise<boolean> {
  if (resolveVertexAuth()) return true;
  const apiKey = await Settings.getGoogleAI();
  return Boolean(apiKey?.trim());
}

/** AI SDK provider for Gemini chat, Google Search grounding and image models. */
export async function createGoogleModelProvider(): Promise<GoogleModelProvider> {
  const vertex = resolveVertexAuth();
  if (vertex) {
    return createVertex({ ...vertex, location: VERTEX_GEMINI_LOCATION });
  }
  const apiKey = await Settings.getGoogleAI();
  if (!apiKey) {
    throw ErrorFactories.sysConfigurationError('Google API key not configured');
  }
  // Scope the DB-sourced key to this client instead of mutating process.env
  // (REV-COR-505 / REV-REF-034).
  return createGoogleGenerativeAI({ apiKey });
}

/** @google/genai client options, e.g. for Gemini Live. */
export async function getGoogleGenAIOptions(vertexLocation: string): Promise<GoogleGenAIOptions> {
  const vertex = resolveVertexAuth();
  if (vertex) {
    return { vertexai: true, ...vertex, location: vertexLocation };
  }
  const apiKey = await Settings.getGoogleAI();
  if (!apiKey) {
    throw ErrorFactories.sysConfigurationError('Google API key not configured');
  }
  return { apiKey };
}
