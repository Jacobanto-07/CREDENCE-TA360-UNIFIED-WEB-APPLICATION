import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { normalizeEndpointUrl } from './src/utils/endpointUrl.ts';
import {
  buildJobSitemapXml,
  CANONICAL_SITE_ORIGIN,
  extractPublicJobSlug,
  isPublicJobPath,
  isStaticAssetPath,
  type PublicJobSitemapEntry,
  rewriteHtmlForPublicJob,
  ROBOTS_TXT_CONTENT,
} from './src/utils/sitemapUtils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_APPS_SCRIPT_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec';

const APPS_SCRIPT_ENDPOINT =
  normalizeEndpointUrl(process.env.APPS_SCRIPT_URL || process.env.VITE_APPS_SCRIPT_URL) ||
  DEFAULT_APPS_SCRIPT_ENDPOINT;

const JOB_DISTRIBUTION_ENDPOINT = normalizeEndpointUrl(
  process.env.JOB_DISTRIBUTION_API_URL || process.env.VITE_JOB_DISTRIBUTION_API_URL
);

const PORT = Number(process.env.PORT) || 3000;

interface PublicJobsFeedPayload {
  success?: boolean;
  data?: {
    jobs?: PublicJobSitemapEntry[];
  };
}

async function fetchPublicJobsForSitemap(): Promise<PublicJobSitemapEntry[]> {
  if (!JOB_DISTRIBUTION_ENDPOINT) {
    return [];
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(JOB_DISTRIBUTION_ENDPOINT);
    endpointUrl.searchParams.set('action', 'job.listPublic');
  } catch {
    return [];
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(endpointUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      return [];
    }
    const parsed = (await response.json()) as PublicJobsFeedPayload;
    if (parsed?.success !== true || !Array.isArray(parsed?.data?.jobs)) {
      return [];
    }
    return parsed.data.jobs;
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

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
      message: 'Only Admins can access this AI feature.',
    };
  }

  return { ok: true, status: 200, code: 'OK', message: '' };
}

interface CorpusCandidate {
  submissionId: string;
  requirementId: string;
  requirementTitle?: string;
  candidateName: string;
  email: string;
  mobile: string;
  location?: string;
  totalExperience?: string;
  currentCompany?: string;
  currentCtc?: string;
  expectedCtc?: string;
  noticePeriod?: string;
  remarks?: string;
  resumeFileName?: string;
  resumeFileId?: string;
  resumeUrl?: string;
  extractionStatus?: string;
  extractionMessage?: string;
  resumeText?: string;
}

interface CorpusExtractionSummary {
  totalCandidates: number;
  extractedOk: number;
  cachedHits: number;
  reprocessed: number;
  missingResume: number;
  unreadable: number;
  unsupported: number;
  needsDriveApi: number;
}

interface CorpusResponsePayload {
  success?: boolean;
  code?: string;
  message?: string;
  data?: {
    candidates?: CorpusCandidate[];
    extractionSummary?: CorpusExtractionSummary;
  };
}

interface MatchCandidatesRequestBody {
  mode?: unknown;
  query?: unknown;
  requirementId?: unknown;
  refreshCache?: unknown;
  limit?: unknown;
}

function normalizeStringList(value: unknown, maxItems: number, maxLen = 240): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    const cleaned = cleanInput(item, maxLen);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

async function fetchAdminResumeCorpus(
  token: string,
  refreshCache: boolean
): Promise<{
  ok: boolean;
  status: number;
  code: string;
  message: string;
  candidates: CorpusCandidate[];
  extractionSummary: CorpusExtractionSummary;
}> {
  let response: globalThis.Response;
  try {
    response = await fetch(APPS_SCRIPT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'tracker.profile.getResumeCorpus',
        token,
        refreshCache,
      }),
    });
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'BACKEND_UNAVAILABLE',
      message: 'Unable to fetch candidate resume corpus from Apps Script backend.',
      candidates: [],
      extractionSummary: emptyExtractionSummary(),
    };
  }

  let parsed: CorpusResponsePayload;
  try {
    parsed = (await response.json()) as CorpusResponsePayload;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'BACKEND_INVALID',
      message: 'Apps Script backend returned an invalid resume corpus response.',
      candidates: [],
      extractionSummary: emptyExtractionSummary(),
    };
  }

  if (!response.ok || parsed.success !== true || !parsed.data) {
    return {
      ok: false,
      status: parsed.code === 'FORBIDDEN' ? 403 : parsed.code === 'UNAUTHORIZED' ? 401 : 502,
      code: parsed.code || 'CORPUS_FETCH_FAILED',
      message:
        parsed.message ||
        'Unable to load candidate resumes. Ensure updated ProfileSubmissions.gs is deployed.',
      candidates: [],
      extractionSummary: emptyExtractionSummary(),
    };
  }

  return {
    ok: true,
    status: 200,
    code: 'OK',
    message: '',
    candidates: Array.isArray(parsed.data.candidates) ? parsed.data.candidates : [],
    extractionSummary: parsed.data.extractionSummary || emptyExtractionSummary(),
  };
}

function emptyExtractionSummary(): CorpusExtractionSummary {
  return {
    totalCandidates: 0,
    extractedOk: 0,
    cachedHits: 0,
    reprocessed: 0,
    missingResume: 0,
    unreadable: 0,
    unsupported: 0,
    needsDriveApi: 0,
  };
}

const CANDIDATE_MATCH_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          submissionId: { type: 'string' },
          matchScore: { type: 'number' },
          matchingSkills: { type: 'array', items: { type: 'string' } },
          missingOrUnverifiedSkills: { type: 'array', items: { type: 'string' } },
          explanation: { type: 'string' },
          supportingEvidence: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'submissionId',
          'matchScore',
          'matchingSkills',
          'missingOrUnverifiedSkills',
          'explanation',
          'supportingEvidence',
        ],
      },
    },
  },
  required: ['matches'],
};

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

  app.post('/api/tracker/match-candidates', async (req: Request, res: Response) => {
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

    const body = (req.body || {}) as MatchCandidatesRequestBody;
    const mode: 'keyword' | 'jd' = body.mode === 'jd' ? 'jd' : 'keyword';
    const query = cleanInput(body.query, 6000);
    const requirementId = cleanInput(body.requirementId, 80);
    const refreshCache = Boolean(body.refreshCache);
    const rawLimit = Number(body.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 50;

    if (!query) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message:
          mode === 'jd'
            ? 'Paste a Job Description to search matching candidates.'
            : 'Enter keywords or skills to search candidates.',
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

    const corpus = await fetchAdminResumeCorpus(token, refreshCache);
    if (!corpus.ok) {
      res.status(corpus.status).json({
        success: false,
        code: corpus.code,
        message: corpus.message,
      });
      return;
    }

    const disclaimer =
      'Match percentages are indicative AI estimates based only on available profile and resume evidence. Missing details are marked unverified and never treated as automatic rejections.';

    if (corpus.candidates.length === 0) {
      res.json({
        success: true,
        data: {
          mode,
          query,
          requirementId: requirementId || null,
          matches: [],
          extractionSummary: corpus.extractionSummary,
          totalEvaluated: 0,
          disclaimer,
        },
      });
      return;
    }

    const evaluated = corpus.candidates.slice(0, 120);
    const bySubmissionId = new Map<string, CorpusCandidate>();
    const compactCorpus = evaluated.map((c) => {
      bySubmissionId.set(c.submissionId, c);
      return {
        submissionId: c.submissionId,
        candidateName: c.candidateName,
        totalExperience: c.totalExperience || null,
        location: c.location || null,
        currentCompany: c.currentCompany || null,
        noticePeriod: c.noticePeriod || null,
        remarks: c.remarks || null,
        resumeStatus: c.extractionStatus || 'missing',
        resumeExcerpt: c.resumeText ? c.resumeText.slice(0, 2600) : '',
      };
    });

    const systemInstruction =
      'You are an objective recruitment matching assistant for Credence TA360. ' +
      'Evaluate candidates ONLY against the provided query or Job Description using strictly the supplied candidate fields and resumeExcerpt. ' +
      'CRITICAL RULES: ' +
      '1) Never invent, guess, or hallucinate skills, experience, locations, employers, or evidence. ' +
      '2) If a field or skill is absent or unreadable in the resume, list it in missingOrUnverifiedSkills rather than rejecting the candidate or inventing a negative claim. ' +
      '3) Quote or closely cite short supportingEvidence snippets verbatim from resumeExcerpt or remarks when present; if no resume text is available, state clearly in explanation that evaluation used profile metadata only. ' +
      '4) Score each relevant candidate objectively from 0 to 100 and include only candidates with matchScore >= 20, sorted highest matchScore first.';

    const inputText = [
      `Search Mode: ${mode === 'jd' ? 'Job Description Match' : 'Keyword & Skills Search'}`,
      `Criteria:\n${query}`,
      '',
      `Candidate Corpus JSON:\n${JSON.stringify(compactCorpus)}`,
    ].join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: inputText,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: CANDIDATE_MATCH_SCHEMA,
        },
        store: false,
      });

      const rawJson = (interaction.output_text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({
          success: false,
          code: 'AI_EMPTY_RESPONSE',
          message: 'Gemini returned an empty matching response. Please try again.',
        });
        return;
      }

      let parsedOut: { matches?: unknown[] };
      try {
        parsedOut = JSON.parse(rawJson) as { matches?: unknown[] };
      } catch {
        res.status(502).json({
          success: false,
          code: 'AI_INVALID_JSON',
          message: 'Gemini returned malformed matching results. Please try again.',
        });
        return;
      }

      const rawMatches = Array.isArray(parsedOut.matches) ? parsedOut.matches : [];
      const seen = new Set<string>();
      const verifiedMatches = [];

      for (const item of rawMatches) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const subId = cleanInput(rec.submissionId, 80);
        if (!subId || seen.has(subId)) continue;
        const author = bySubmissionId.get(subId);
        if (!author) continue;
        seen.add(subId);

        const rawScore = Number(rec.matchScore);
        const matchScore = Number.isFinite(rawScore)
          ? Math.max(0, Math.min(100, Math.round(rawScore)))
          : 0;

        // Always copy authoritative candidate fields directly from the backend corpus
        verifiedMatches.push({
          submissionId: author.submissionId,
          requirementId: author.requirementId,
          requirementTitle: author.requirementTitle || author.requirementId,
          candidateName: author.candidateName,
          email: author.email,
          mobile: author.mobile,
          location: author.location || '',
          totalExperience: author.totalExperience || '',
          currentCompany: author.currentCompany || '',
          currentCtc: author.currentCtc || '',
          expectedCtc: author.expectedCtc || '',
          noticePeriod: author.noticePeriod || '',
          resumeFileName: author.resumeFileName || '',
          resumeFileId: author.resumeFileId || '',
          resumeUrl: author.resumeUrl || '',
          extractionStatus: author.extractionStatus || 'missing',
          matchScore,
          matchingSkills: normalizeStringList(rec.matchingSkills, 15, 80),
          missingOrUnverifiedSkills: normalizeStringList(rec.missingOrUnverifiedSkills, 15, 80),
          explanation: cleanInput(rec.explanation, 500),
          supportingEvidence: normalizeStringList(rec.supportingEvidence, 6, 280),
        });
      }

      verifiedMatches.sort((a, b) => b.matchScore - a.matchScore);

      res.json({
        success: true,
        data: {
          mode,
          query,
          requirementId: requirementId || null,
          matches: verifiedMatches.slice(0, limit),
          extractionSummary: corpus.extractionSummary,
          totalEvaluated: evaluated.length,
          disclaimer,
        },
      });
    } catch (err) {
      const errMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to run AI candidate matching via Gemini.';
      res.status(502).json({
        success: false,
        code: 'AI_MATCH_FAILED',
        message: errMessage,
      });
    }
  });

  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(ROBOTS_TXT_CONTENT);
  });

  app.get('/sitemap.xml', async (_req: Request, res: Response) => {
    try {
      const jobs = await fetchPublicJobsForSitemap();
      const xml = buildJobSitemapXml(jobs, CANONICAL_SITE_ORIGIN);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
      res.status(200).send(xml);
    } catch {
      const fallbackXml = buildJobSitemapXml([], CANONICAL_SITE_ORIGIN);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(fallbackXml);
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      message: 'API route not found.',
    });
  });

  app.use((req: Request, res: Response, next) => {
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      !req.path.startsWith('/api/') &&
      req.path !== '/sitemap.xml' &&
      req.path !== '/robots.txt' &&
      !isStaticAssetPath(req.path) &&
      !isPublicJobPath(req.path)
    ) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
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
    app.get('*', (req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        const slug = extractPublicJobSlug(req.path);
        if (slug) {
          const html = fs.readFileSync(indexFile, 'utf-8');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.status(200).send(rewriteHtmlForPublicJob(html, slug));
          return;
        }
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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
