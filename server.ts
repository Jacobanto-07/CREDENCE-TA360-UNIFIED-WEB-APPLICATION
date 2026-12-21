import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { normalizeEndpointUrl } from './src/utils/endpointUrl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_APPS_SCRIPT_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec';

const APPS_SCRIPT_ENDPOINT =
  normalizeEndpointUrl(process.env.VITE_APPS_SCRIPT_URL || process.env.APPS_SCRIPT_URL) ||
  DEFAULT_APPS_SCRIPT_ENDPOINT;

const PORT = Number(process.env.PORT) || 3000;

interface AuthMePayload {
  success?: boolean;
  code?: string;
  message?: string;
  data?: {
    user?: {
      id?: string;
      name?: string;
      email?: string;
      role?: string;
    };
  };
}

interface GenerateJdRequestBody {
  jobTitle?: unknown;
  companyName?: unknown;
  location?: unknown;
  experience?: unknown;
  skills?: unknown;
  department?: unknown;
  previousJd?: unknown;
}

function cleanInput(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLength);
}

async function verifyAdminSession(token: string): Promise<{ ok: boolean; status: number; code: string; message: string }> {
  let response: globalThis.Response;
  try {
    response = await fetch(APPS_SCRIPT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'tracker.authMe',
        token,
      }),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      message: 'Unable to verify Admin session with the authentication backend.',
    };
  }

  let parsed: AuthMePayload;
  try {
    parsed = (await response.json()) as AuthMePayload;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'AUTH_SERVICE_INVALID',
      message: 'Authentication backend returned an invalid response.',
    };
  }

  if (!response.ok || parsed.success !== true || !parsed.data?.user) {
    return {
      ok: false,
      status: 401,
      code: parsed.code || 'UNAUTHORIZED',
      message: parsed.message || 'Authentication required. Sign in again.',
    };
  }

  if (parsed.data.user.role !== 'Admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'Only Admins can generate Job Descriptions.',
    };
  }

  return { ok: true, status: 200, code: 'OK', message: '' };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.post('/api/tracker/generate-jd', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

    if (!token) {
      res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        message: 'Authentication required. Sign in as an Admin.',
      });
      return;
    }

    const authCheck = await verifyAdminSession(token);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({
        success: false,
        code: authCheck.code,
        message: authCheck.message,
      });
      return;
    }

    const body = (req.body || {}) as GenerateJdRequestBody;
    const jobTitle = cleanInput(body.jobTitle, 160);
    const companyName = cleanInput(body.companyName, 160);
    const location = cleanInput(body.location, 160);
    const experience = cleanInput(body.experience, 120);
    const skills = cleanInput(body.skills, 600);
    const department = cleanInput(body.department, 120);
    const previousJd = cleanInput(body.previousJd, 4000);

    if (!jobTitle || !companyName || !location || !experience || !skills) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message:
          'Job Title, Company Name, Location, Experience, and Skills are required to generate a Job Description.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        success: false,
        code: 'GEMINI_KEY_MISSING',
        message:
          'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets and try again.',
      });
      return;
    }

    const promptLines = [
      `Job Title: ${jobTitle}`,
      `Company Name: ${companyName}`,
      `Location: ${location}`,
      `Experience Required: ${experience}`,
      `Required Skills: ${skills}`,
    ];
    if (department) {
      promptLines.push(`Department: ${department}`);
    }
    if (previousJd) {
      promptLines.push(
        `Please write a fresh, improved alternative Job Description distinct from this prior draft:\n${previousJd}`
      );
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an experienced technical and corporate recruiter writing a clear, accurate, ready-to-publish Job Description. Output clean plain text only (no Markdown asterisks, hashes, or code fences) using concise section headings (Role Summary, Key Responsibilities, Required Skills & Experience, Qualifications & Work Setup) and simple hyphen bullet points (- ). Ground every detail in the provided role inputs without inventing salary figures or unrealistic perks.',
        input: promptLines.join('\n'),
        store: false,
      });

      const jobDescription = (interaction.output_text ?? '').trim();
      if (!jobDescription) {
        res.status(502).json({
          success: false,
          code: 'AI_EMPTY_RESPONSE',
          message: 'Gemini returned an empty Job Description. Please try generating again.',
        });
        return;
      }

      res.json({
        success: true,
        data: {
          jobDescription,
        },
      });
    } catch (err) {
      const errMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to generate Job Description via Gemini.';
      res.status(502).json({
        success: false,
        code: 'AI_GENERATION_FAILED',
        message: errMessage,
      });
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      message: 'API route not found.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Production build not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Credence TA360 server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
