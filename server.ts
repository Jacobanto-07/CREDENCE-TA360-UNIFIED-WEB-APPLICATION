import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { GoogleGenAI } from '@google/genai';
import { normalizeEndpointUrl } from './src/utils/endpointUrl.ts';
import {
  sanitizeParsedResumeFields,
  sanitizeParsedResumeSummary,
} from './src/utils/resumeParsingUtils.ts';
import {
  dispatchInterviewAutomationFallback,
  FallbackDispatchError,
  type VerifiedTrackerActor,
} from './src/server/interviewAutomationFallback.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_APPS_SCRIPT_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec';

const APPS_SCRIPT_ENDPOINT =
  normalizeEndpointUrl(process.env.APPS_SCRIPT_URL || process.env.VITE_APPS_SCRIPT_URL) ||
  DEFAULT_APPS_SCRIPT_ENDPOINT;

const PORT = Number(process.env.PORT) || 3000;

const ROBOTS_TXT_CONTENT = [
  'User-agent: *',
  'Disallow: /admin',
  'Disallow: /admin/',
  'Disallow: /recruiter',
  'Disallow: /recruiter/',
  'Disallow: /login',
  'Disallow: /unauthorized',
  'Disallow: /register',
  'Disallow: /register/',
  'Disallow: /api/',
  '',
].join('\n');

const STATIC_ASSET_EXT_REGEX =
  /\.(?:js|mjs|cjs|css|map|json|xml|txt|ico|png|jpe?g|gif|svg|webp|avif|woff2?|ttf|eot|otf|pdf|zip|webmanifest)$/i;

function isStaticAssetPath(pathname: string): boolean {
  return STATIC_ASSET_EXT_REGEX.test(pathname);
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

async function verifyTrackerSession(
  token: string,
  allowedRoles: Array<'Admin' | 'Recruiter'>
): Promise<{
  ok: boolean;
  status: number;
  code: string;
  message: string;
  role?: 'Admin' | 'Recruiter';
  userId?: string;
  name?: string;
  email?: string;
}> {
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
      message: 'Unable to verify session with the authentication backend.',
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

  const userRole = parsed.data.user.role;
  if (
    (userRole !== 'Admin' && userRole !== 'Recruiter') ||
    !allowedRoles.includes(userRole)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message:
        allowedRoles.length === 1 && allowedRoles[0] === 'Admin'
          ? 'Only Admins can access this AI feature.'
          : 'You do not have permission to access this feature.',
    };
  }

  return {
    ok: true,
    status: 200,
    code: 'OK',
    message: '',
    role: userRole,
    userId: parsed.data.user.id,
    name: parsed.data.user.name || parsed.data.user.email || 'User',
    email: parsed.data.user.email || '',
  };
}

async function verifyAdminSession(token: string): Promise<{ ok: boolean; status: number; code: string; message: string }> {
  return verifyTrackerSession(token, ['Admin']);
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
          matchedEducation: { type: 'string' },
          matchedLocation: { type: 'string' },
          matchedCompanies: { type: 'array', items: { type: 'string' } },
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

const PARSE_RESUME_SCHEMA = {
  type: 'object',
  properties: {
    fullName: { type: 'string', description: 'Candidate full name as written in the resume, or empty string if missing.' },
    phone: { type: 'string', description: 'Primary phone/mobile number including country code if present, or empty string.' },
    email: { type: 'string', description: 'Primary email address, or empty string.' },
    totalExperience: { type: 'string', description: 'Total professional experience in years as a number string (e.g. "3.5" or "0" for fresher), or empty string.' },
    currentDesignation: { type: 'string', description: 'Most recent job title / role, or empty string.' },
    currentCompany: { type: 'string', description: 'Most recent or current employer name, or empty string.' },
    location: { type: 'string', description: 'Candidate city/location if listed, or empty string.' },
    education: { type: 'string', description: 'Highest degree and institution if listed, or empty string.' },
    skills: { type: 'array', items: { type: 'string' }, description: 'Key technical and domain skills listed.' },
    previousCompanies: { type: 'array', items: { type: 'string' }, description: 'Previous employer names listed.' },
  },
  required: [
    'fullName',
    'phone',
    'email',
    'totalExperience',
    'currentDesignation',
    'currentCompany',
  ],
};

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function extractTextFromDocxBuffer(buffer: Buffer): string {
  // Parse ZIP local file headers to read word/document.xml and headers/footers (zero external dependencies)
  const MAX_DECOMPRESSED_BYTES = 5 * 1024 * 1024;
  const headerChunks: string[] = [];
  let documentChunk = '';
  const footerChunks: string[] = [];
  let offset = 0;

  const xmlToText = (xml: string): string =>
    decodeXmlEntities(
      xml
        .replace(/<\/w:p>/gi, '\n')
        .replace(/<w:tab[^>]*\/?>/gi, ' ')
        .replace(/<w:br[^>]*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();

  while (offset + 30 <= buffer.length) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x04034b50) break;
    const generalPurposeFlag = buffer.readUInt16LE(offset + 6);
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    let compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd + extraLen > buffer.length) break;

    const entryName = buffer.subarray(nameStart, nameEnd).toString('utf8').replace(/\\/g, '/').toLowerCase();
    const dataStart = nameEnd + extraLen;

    // Handle entries using data descriptor (flag bit 3) by scanning for next header
    let dataEnd = dataStart + compressedSize;
    if ((generalPurposeFlag & 0x08) !== 0 && compressedSize === 0) {
      const nextHeader = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
      const nextCentral = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart);
      const candidates = [nextHeader, nextCentral].filter((idx) => idx > dataStart);
      if (candidates.length > 0) {
        dataEnd = Math.min(...candidates);
        const descPos = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataEnd);
        if (descPos >= dataStart && dataEnd - descPos <= 16) {
          dataEnd = descPos;
        }
      } else {
        dataEnd = buffer.length;
      }
      compressedSize = dataEnd - dataStart;
    }

    const isRelevantXml =
      entryName === 'word/document.xml' ||
      /^word\/header\d*\.xml$/.test(entryName) ||
      /^word\/footer\d*\.xml$/.test(entryName);

    if (isRelevantXml && dataEnd <= buffer.length) {
      const payload = buffer.subarray(dataStart, dataEnd);
      try {
        let xmlBuf: Buffer | null = null;
        if (compressionMethod === 0) {
          xmlBuf = payload;
        } else if (compressionMethod === 8) {
          xmlBuf = zlib.inflateRawSync(payload, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
        }
        if (xmlBuf) {
          const text = xmlToText(xmlBuf.toString('utf8'));
          if (text) {
            if (entryName === 'word/document.xml') {
              documentChunk = text;
            } else if (entryName.startsWith('word/header')) {
              headerChunks.push(text);
            } else {
              footerChunks.push(text);
            }
          }
        }
      } catch {
        // Ignore malformed optional XML part and continue
      }
    }

    offset = dataEnd;
  }

  return [...headerChunks, documentChunk, ...footerChunks]
    .filter(Boolean)
    .join('\n')
    .trim()
    .slice(0, 16000);
}

function extractTextFromLegacyDocBuffer(buffer: Buffer): string {
  // Handle RTF files saved with a .doc extension
  const head = buffer.subarray(0, 6).toString('latin1');
  if (head.startsWith('{\\rtf')) {
    const rtfText = buffer
      .toString('latin1')
      .replace(/\\par[d]?\b/gi, '\n')
      .replace(/\\tab\b/gi, ' ')
      .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\{|\\\}|\\\\/g, (m) => m[1])
      .replace(/\\[a-z]+-?\d* ?/gi, '')
      .replace(/[{}]/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    if (rtfText.length >= 20) {
      return rtfText.slice(0, 16000);
    }
  }

  // Extract printable ASCII runs (latin1)
  const asciiMatches = buffer.toString('latin1').match(/[A-Za-z0-9@._+/:;,'"&()\- \t]{8,}/g) || [];
  const asciiChunks = asciiMatches
    .map((chunk) => chunk.replace(/\s+/g, ' ').trim())
    .filter(
      (chunk) =>
        /[A-Za-z]{3,}/.test(chunk) &&
        !/^Microsoft Word|^Normal\.dotm|^bjbj|^Root Entry|^WordDocument|^SummaryInformation/i.test(chunk)
    );

  // Extract printable UTF-16LE runs (common in Word 97-2003 OLE2 .doc files)
  const utf16Text = buffer.subarray(0, Math.min(buffer.length, 512 * 1024)).toString('utf16le');
  const utf16Matches = utf16Text.match(/[A-Za-z0-9@._+/:;,'"&()\- \t\r\n]{10,}/g) || [];
  const utf16Chunks = utf16Matches
    .map((chunk) => chunk.replace(/[ \t]+/g, ' ').replace(/\r?\n/g, '\n').trim())
    .filter(
      (chunk) =>
        /[A-Za-z]{3,}/.test(chunk) &&
        !/^Microsoft Word|^Normal\.dotm|^Root Entry|^WordDocument|^SummaryInformation|^Times New Roman|^Calibri/i.test(chunk)
    );

  const seen = new Set<string>();
  const combined: string[] = [];
  for (const chunk of [...asciiChunks, ...utf16Chunks]) {
    const key = chunk.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(chunk);
  }

  return combined.join('\n').trim().slice(0, 16000);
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

const OAUTH_STATE_SECRET =
  process.env.OAUTH_STATE_SECRET ||
  process.env.AUTH_HMAC_SECRET ||
  crypto.randomBytes(32).toString('hex');

interface PendingCalendarOAuth {
  nonce: string;
  userId: string;
  provider: 'google' | 'microsoft';
  trackerToken: string;
  redirectUri: string;
  expectedOrigin: string;
  expiresAt: number;
}

const pendingCalendarOAuthMap = new Map<string, PendingCalendarOAuth>();

function pruneExpiredOAuthStates() {
  const now = Date.now();
  for (const [key, entry] of pendingCalendarOAuthMap.entries()) {
    if (entry.expiresAt < now) {
      pendingCalendarOAuthMap.delete(key);
    }
  }
}

function resolveRequestBaseUrl(req: Request): string {
  const configuredAppUrl = normalizeEndpointUrl(process.env.APP_URL);
  if (configuredAppUrl) {
    return configuredAppUrl.replace(/\/+$/, '');
  }
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  return `${proto}://${host}`;
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderOAuthCallbackHtml(payload: {
  success: boolean;
  provider: string;
  accountEmail?: string;
  message: string;
  expectedOrigin: string;
}): string {
  const serialized = JSON.stringify({
    type: 'TA360_CALENDAR_OAUTH_RESULT',
    success: payload.success,
    provider: payload.provider,
    accountEmail: payload.accountEmail || '',
    message: payload.message,
  });
  const originJson = JSON.stringify(payload.expectedOrigin || '*');
  return [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8" /><title>Calendar Connection — Credence TA360</title>',
    '<style>body{font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;}',
    '.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;max-width:420px;width:100%;padding:24px;box-shadow:0 4px 16px rgba(15,23,42,0.06);}',
    'h1{font-size:18px;margin:0 0 8px 0;}p{font-size:14px;color:#475569;margin:0 0 16px 0;}</style></head><body>',
    '<div class="card">',
    `<h1>${payload.success ? 'Calendar Connected' : 'Calendar Connection Failed'}</h1>`,
    `<p>${escapeHtmlAttr(payload.message)}</p>`,
    '<p style="font-size:12px;color:#64748b">You can close this window and return to Credence TA360.</p>',
    '</div>',
    '<script>',
    `try { if (window.opener) { window.opener.postMessage(${serialized}, ${originJson}); } } catch (e) {}`,
    'setTimeout(function(){ window.close(); }, 1200);',
    '</script></body></html>',
  ].join('');
}

async function callAppsScriptPost<T>(action: string, payload: Record<string, unknown>): Promise<{
  success: boolean;
  code?: string;
  message?: string;
  data?: T;
}> {
  const resp = await fetch(APPS_SCRIPT_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({ action, ...payload }),
  });
  return (await resp.json()) as {
    success: boolean;
    code?: string;
    message?: string;
    data?: T;
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const standardJsonParser = express.json({ limit: '256kb' });
  const resumeJsonParser = express.json({ limit: '4mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/registration/parse-resume') {
      resumeJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      res.status(413).json({
        success: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Resume file payload is too large. Please upload a PDF up to 1 MB.',
      });
      return;
    }
    if (bodyErr?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({
        success: false,
        code: 'INVALID_JSON',
        message: 'Invalid request payload sent to the server.',
      });
      return;
    }
    next(err);
  });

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
        message: 'Authentication required. Please sign in.',
      });
      return;
    }

    const authCheck = await verifyTrackerSession(token, ['Admin', 'Recruiter']);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({
        success: false,
        code: authCheck.code,
        message: authCheck.message,
      });
      return;
    }

    const scope: 'all' | 'recruiter' = authCheck.role === 'Recruiter' ? 'recruiter' : 'all';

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
            : 'Enter skills, experience, education, location, or company keywords to search resumes.',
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
          scope,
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
        resumeExcerpt: c.resumeText ? c.resumeText.slice(0, 3200) : '',
      };
    });

    const systemInstruction =
      'You are an objective recruitment matching assistant for Credence TA360. ' +
      'Evaluate candidates ONLY against the provided natural-language query or Job Description using strictly the supplied candidate fields and resumeExcerpt (extracted from Google Drive PDF/DOC/DOCX resumes). ' +
      'Evaluate ALL five dimensions whenever present in the query or resume: ' +
      'skills, total/relevant experience, education (degrees, majors, institutions), location (current/preferred city), and current/previous companies. ' +
      'CRITICAL RULES: ' +
      '1) Never invent, guess, or hallucinate skills, experience, education, locations, employers, or evidence. ' +
      '2) If a field or skill is absent or unreadable in the resume, list it in missingOrUnverifiedSkills rather than rejecting the candidate or inventing a negative claim. ' +
      '3) Populate matchedEducation (string), matchedLocation (string), and matchedCompanies (string array of previous/current employers explicitly found in resumeExcerpt or profile) ONLY from verifiable facts in the provided data. ' +
      '4) Quote or closely cite short supportingEvidence snippets verbatim from resumeExcerpt or remarks when present; if no resume text is available, state clearly in explanation that evaluation used profile metadata only. ' +
      '5) Score each relevant candidate objectively from 0 to 100 and include only candidates with matchScore >= 20, sorted highest matchScore first.';

    const inputText = [
      `Search Mode: ${mode === 'jd' ? 'Job Description Match' : 'Natural-Language Resume Search (Skills, Experience, Education, Location, Previous Companies)'}`,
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
        const matchedEducation = cleanInput(rec.matchedEducation, 180);
        const matchedLocation = cleanInput(rec.matchedLocation, 120) || author.location || '';
        const matchedCompanies = normalizeStringList(rec.matchedCompanies, 8, 100);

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
          ...(matchedEducation ? { matchedEducation } : {}),
          ...(matchedLocation ? { matchedLocation } : {}),
          ...(matchedCompanies.length > 0 ? { matchedCompanies } : {}),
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
          scope,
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

  app.post(
    '/api/registration/parse-resume',
    async (req: Request, res: Response) => {
      const body = (req.body || {}) as {
        fileName?: unknown;
        mimeType?: unknown;
        sizeBytes?: unknown;
        base64Content?: unknown;
      };

      const fileName = cleanInput(body.fileName, 180);
      const mimeType = cleanInput(body.mimeType, 120).toLowerCase();
      const base64Content = String(body.base64Content || '').trim();

      if (!fileName || !base64Content) {
        res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'A resume file is required for automatic parsing.',
        });
        return;
      }

      let fileBuffer: Buffer;
      try {
        fileBuffer = Buffer.from(base64Content, 'base64');
      } catch {
        res.status(400).json({
          success: false,
          code: 'INVALID_BASE64',
          message: 'Unable to decode uploaded resume file.',
        });
        return;
      }

      if (fileBuffer.length === 0 || fileBuffer.length > 2 * 1024 * 1024) {
        res.status(400).json({
          success: false,
          code: 'FILE_SIZE_INVALID',
          message: 'Resume must be a non-empty file up to 2 MB.',
        });
        return;
      }

      const lowerName = fileName.toLowerCase();
      const isPdf = lowerName.endsWith('.pdf') || mimeType === 'application/pdf';
      const isDocx =
        lowerName.endsWith('.docx') ||
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const isDoc =
        (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx')) ||
        mimeType === 'application/msword';

      if (!isPdf && !isDocx && !isDoc) {
        res.status(400).json({
          success: false,
          code: 'UNSUPPORTED_FORMAT',
          message: 'Only PDF, DOC, and DOCX resumes can be parsed automatically.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          success: false,
          code: 'GEMINI_KEY_MISSING',
          message:
            'Automatic resume parsing is currently unavailable. Please enter your details manually.',
        });
        return;
      }

      const systemInstruction =
        'You are an accurate resume parser for Credence TA360 candidate registration. ' +
        'Extract ONLY facts explicitly written in the uploaded resume. ' +
        'Return empty string "" for any field not clearly present—never guess or invent values. ' +
        'IMPORTANT: Do NOT extract, estimate, or output Current CTC, Expected CTC, salary, compensation, or Notice Period under any circumstances. ' +
        'For totalExperience, output numeric years as a plain number string (e.g. "4.5" or "0" if fresher). ' +
        'For currentDesignation, extract the most recent role/job title. ' +
        'For currentCompany, extract the most recent or current employer name.';

      try {
        let inputPayload:
          | string
          | Array<
              | { type: 'document'; mime_type: string; data: string }
              | { type: 'text'; text: string }
            >;

        if (isPdf) {
          inputPayload = [
            {
              type: 'document',
              mime_type: 'application/pdf',
              data: fileBuffer.toString('base64'),
            },
            {
              type: 'text',
              text: 'Extract candidate registration details from this resume. Never include Current CTC, Expected CTC, salary, or Notice Period.',
            },
          ];
        } else {
          const extractedText = isDocx
            ? extractTextFromDocxBuffer(fileBuffer)
            : extractTextFromLegacyDocBuffer(fileBuffer);

          if (!extractedText) {
            res.status(422).json({
              success: false,
              code: 'UNREADABLE_RESUME',
              message:
                'Could not extract readable text from this document. Please fill in your details manually.',
            });
            return;
          }

          inputPayload =
            'Extract candidate registration details from the resume text below. Never include Current CTC, Expected CTC, salary, or Notice Period.\n\n' +
            extractedText;
        }

        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: inputPayload,
          generation_config: {
            thinking_level: 'minimal',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: PARSE_RESUME_SCHEMA,
          },
          store: false,
        });

        const rawJson = (interaction.output_text ?? '').trim();
        if (!rawJson) {
          res.status(502).json({
            success: false,
            code: 'AI_EMPTY_RESPONSE',
            message: 'Resume parser returned an empty response. Please fill in the fields manually.',
          });
          return;
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawJson);
        } catch {
          res.status(502).json({
            success: false,
            code: 'AI_INVALID_JSON',
            message: 'Resume parser returned malformed data. Please fill in the fields manually.',
          });
          return;
        }

        // Strict server-side allowlist guaranteeing currentCtc, expectedCtc, and noticePeriod are never returned
        const safeFields = sanitizeParsedResumeFields(parsedJson);
        const safeSummary = sanitizeParsedResumeSummary(parsedJson);

        res.json({
          success: true,
          data: {
            fields: safeFields,
            summary: safeSummary,
          },
        });
      } catch (err) {
        const errMessage =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to parse resume right now. Please enter your details manually.';
        res.status(502).json({
          success: false,
          code: 'AI_PARSE_FAILED',
          message: errMessage,
        });
      }
    }
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      success: true,
      status: 'ok',
      service: 'credence-ta360',
    });
  });

  app.get('/api/calendar/oauth/config', (_req: Request, res: Response) => {
    const googleClientId = (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim();
    const googleClientSecret = (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
    const msClientId = (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim();
    const msClientSecret = (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim();
    const waToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const waPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();

    res.json({
      success: true,
      data: {
        googleConfigured: Boolean(googleClientId && googleClientSecret),
        microsoftConfigured: Boolean(msClientId && msClientSecret),
        whatsappConfigured: Boolean(waToken && waPhoneId),
        geminiConfigured: Boolean(getGeminiClient()),
      },
    });
  });

  app.get('/api/calendar/connection-status', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (!token) {
      res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }

    const authCheck = await verifyTrackerSession(token, ['Admin', 'Recruiter']);
    if (!authCheck.ok || !authCheck.userId || !authCheck.role) {
      res.status(authCheck.status).json({
        success: false,
        code: authCheck.code,
        message: authCheck.message,
      });
      return;
    }

    const ai = getGeminiClient();
    const serverCaps = {
      googleConfigured: Boolean(
        (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim() &&
          (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim()
      ),
      microsoftConfigured: Boolean(
        (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim() &&
          (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim()
      ),
      whatsappConfigured: Boolean(
        (process.env.WHATSAPP_ACCESS_TOKEN || '').trim() &&
          (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
      ),
      geminiConfigured: Boolean(ai),
    };

    try {
      let statusRes = await callAppsScriptPost<{
        connection?: unknown;
        connections?: unknown[];
        capabilities?: Partial<typeof serverCaps>;
        emailInvitesSupported?: boolean;
        loginEmail?: string;
      }>('tracker.calendar.getStatus', { token });

      if (
        !statusRes.success &&
        (statusRes.code === 'UNKNOWN_ACTION' ||
          String(statusRes.message || '').startsWith('Unsupported tracker action:'))
      ) {
        const actor: VerifiedTrackerActor = {
          userId: authCheck.userId,
          name: authCheck.name || authCheck.email || 'User',
          email: authCheck.email || '',
          role: authCheck.role,
        };
        const fbData = (await dispatchInterviewAutomationFallback({
          action: 'tracker.calendar.getStatus',
          body: {},
          token,
          actor,
          appsScriptEndpoint: APPS_SCRIPT_ENDPOINT,
          ai,
        })) as typeof statusRes.data;
        statusRes = { success: true, data: fbData };
      }

      if (!statusRes.success || !statusRes.data) {
        res.status(502).json({
          success: false,
          code: statusRes.code || 'TRACKER_ERROR',
          message: statusRes.message || 'Unable to load calendar connection status.',
        });
        return;
      }

      const rawCaps = statusRes.data.capabilities;
      res.json({
        success: true,
        data: {
          ...statusRes.data,
          capabilities: {
            googleConfigured: Boolean(serverCaps.googleConfigured || rawCaps?.googleConfigured),
            microsoftConfigured: Boolean(
              serverCaps.microsoftConfigured || rawCaps?.microsoftConfigured
            ),
            whatsappConfigured: Boolean(
              serverCaps.whatsappConfigured || rawCaps?.whatsappConfigured
            ),
            geminiConfigured: Boolean(serverCaps.geminiConfigured || rawCaps?.geminiConfigured),
          },
        },
      });
    } catch (err) {
      if (err instanceof FallbackDispatchError) {
        res.status(err.status).json({
          success: false,
          code: err.code,
          message: err.message,
        });
        return;
      }
      res.status(502).json({
        success: false,
        code: 'TRACKER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to load calendar connection status.',
      });
    }
  });

  app.post('/api/calendar/oauth/authorize-url', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (!token) {
      res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }

    const authCheck = await verifyTrackerSession(token, ['Admin', 'Recruiter']);
    if (!authCheck.ok || !authCheck.userId) {
      res.status(authCheck.status).json({ success: false, code: authCheck.code, message: authCheck.message });
      return;
    }

    const body = (req.body || {}) as { provider?: unknown; returnOrigin?: unknown };
    const provider = cleanInput(body.provider, 20).toLowerCase();
    if (provider !== 'google' && provider !== 'microsoft') {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Supported calendar providers are "google" and "microsoft".',
      });
      return;
    }

    pruneExpiredOAuthStates();
    const baseUrl = resolveRequestBaseUrl(req);
    const redirectUri = `${baseUrl}/api/calendar/oauth/callback`;
    const expectedOrigin = cleanInput(body.returnOrigin, 240) || baseUrl;
    const nonce = crypto.randomBytes(18).toString('base64url');
    const sig = crypto
      .createHmac('sha256', OAUTH_STATE_SECRET)
      .update(`${nonce}.${authCheck.userId}.${provider}`)
      .digest('base64url');
    const state = `${nonce}.${sig}`;

    if (provider === 'google') {
      const clientId = (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim();
      const clientSecret = (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim();
      if (!clientId || !clientSecret) {
        res.status(503).json({
          success: false,
          code: 'CALENDAR_OAUTH_UNCONFIGURED',
          message:
            'Google Calendar OAuth client credentials (GOOGLE_CALENDAR_CLIENT_ID / GOOGLE_CALENDAR_CLIENT_SECRET) are not configured on the server.',
        });
        return;
      }

      pendingCalendarOAuthMap.set(nonce, {
        nonce,
        userId: authCheck.userId,
        provider: 'google',
        trackerToken: token,
        redirectUri,
        expectedOrigin,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent select_account',
        include_granted_scopes: 'true',
        scope: [
          'https://www.googleapis.com/auth/calendar.events',
          'https://www.googleapis.com/auth/calendar.readonly',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/userinfo.profile',
        ].join(' '),
        state,
      });

      res.json({
        success: true,
        data: {
          provider: 'google',
          authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
        },
      });
      return;
    }

    const msClientId = (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim();
    const msClientSecret = (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim();
    const msTenant = (process.env.MICROSOFT_OAUTH_TENANT_ID || 'common').trim();
    if (!msClientId || !msClientSecret) {
      res.status(503).json({
        success: false,
        code: 'CALENDAR_OAUTH_UNCONFIGURED',
        message:
          'Microsoft Outlook OAuth credentials (MICROSOFT_OAUTH_CLIENT_ID / MICROSOFT_OAUTH_CLIENT_SECRET) are not configured on the server.',
      });
      return;
    }

    pendingCalendarOAuthMap.set(nonce, {
      nonce,
      userId: authCheck.userId,
      provider: 'microsoft',
      trackerToken: token,
      redirectUri,
      expectedOrigin,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    const msParams = new URLSearchParams({
      client_id: msClientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      response_mode: 'query',
      prompt: 'select_account',
      scope: 'offline_access User.Read Calendars.ReadWrite OnlineMeetings.ReadWrite',
      state,
    });

    res.json({
      success: true,
      data: {
        provider: 'microsoft',
        authorizeUrl: `https://login.microsoftonline.com/${encodeURIComponent(msTenant)}/oauth2/v2.0/authorize?${msParams.toString()}`,
      },
    });
  });

  app.get('/api/calendar/oauth/callback', async (req: Request, res: Response) => {
    pruneExpiredOAuthStates();
    const rawState = String(req.query.state || '');
    const code = String(req.query.code || '');
    const oauthErr = String(req.query.error_description || req.query.error || '');

    const dotIdx = rawState.indexOf('.');
    const nonce = dotIdx > 0 ? rawState.slice(0, dotIdx) : '';
    const sig = dotIdx > 0 ? rawState.slice(dotIdx + 1) : '';
    const pending = nonce ? pendingCalendarOAuthMap.get(nonce) : undefined;
    if (nonce) pendingCalendarOAuthMap.delete(nonce);

    if (!pending || pending.expiresAt < Date.now()) {
      res.status(400).send(
        renderOAuthCallbackHtml({
          success: false,
          provider: 'calendar',
          message: 'Calendar authorization session expired or invalid. Please retry connecting from Credence TA360.',
          expectedOrigin: '*',
        })
      );
      return;
    }

    const expectedSig = crypto
      .createHmac('sha256', OAUTH_STATE_SECRET)
      .update(`${pending.nonce}.${pending.userId}.${pending.provider}`)
      .digest('base64url');
    if (!sig || sig !== expectedSig) {
      res.status(403).send(
        renderOAuthCallbackHtml({
          success: false,
          provider: pending.provider,
          message: 'Invalid OAuth security state signature.',
          expectedOrigin: pending.expectedOrigin,
        })
      );
      return;
    }

    if (oauthErr || !code) {
      res.status(400).send(
        renderOAuthCallbackHtml({
          success: false,
          provider: pending.provider,
          message: oauthErr || 'Calendar authorization was cancelled.',
          expectedOrigin: pending.expectedOrigin,
        })
      );
      return;
    }

    try {
      let accessToken = '';
      let refreshToken = '';
      let expiresIn = 3600;
      let scopes = '';
      let accountEmail = '';
      let displayName = '';

      if (pending.provider === 'google') {
        const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: (process.env.GOOGLE_CALENDAR_CLIENT_ID || '').trim(),
            client_secret: (process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '').trim(),
            redirect_uri: pending.redirectUri,
            grant_type: 'authorization_code',
          }),
        });
        const tokenJson = (await tokenResp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
          error_description?: string;
        };
        if (!tokenResp.ok || !tokenJson.access_token) {
          throw new Error(tokenJson.error_description || 'Google token exchange failed.');
        }
        accessToken = tokenJson.access_token;
        refreshToken = tokenJson.refresh_token || '';
        expiresIn = Number(tokenJson.expires_in) || 3600;
        scopes = tokenJson.scope || 'calendar';

        const profileResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const profileJson = (await profileResp.json()) as { email?: string; name?: string };
        accountEmail = String(profileJson.email || '').trim().toLowerCase();
        displayName = String(profileJson.name || '').trim();
      } else {
        const msTenant = (process.env.MICROSOFT_OAUTH_TENANT_ID || 'common').trim();
        const tokenResp = await fetch(
          `https://login.microsoftonline.com/${encodeURIComponent(msTenant)}/oauth2/v2.0/token`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: (process.env.MICROSOFT_OAUTH_CLIENT_ID || '').trim(),
              client_secret: (process.env.MICROSOFT_OAUTH_CLIENT_SECRET || '').trim(),
              code,
              redirect_uri: pending.redirectUri,
              grant_type: 'authorization_code',
              scope: 'offline_access User.Read Calendars.ReadWrite OnlineMeetings.ReadWrite',
            }),
          }
        );
        const tokenJson = (await tokenResp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
          error_description?: string;
        };
        if (!tokenResp.ok || !tokenJson.access_token) {
          throw new Error(tokenJson.error_description || 'Microsoft token exchange failed.');
        }
        accessToken = tokenJson.access_token;
        refreshToken = tokenJson.refresh_token || '';
        expiresIn = Number(tokenJson.expires_in) || 3600;
        scopes = tokenJson.scope || 'Calendars.ReadWrite';

        const meResp = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const meJson = (await meResp.json()) as {
          mail?: string;
          userPrincipalName?: string;
          displayName?: string;
        };
        accountEmail = String(meJson.mail || meJson.userPrincipalName || '').trim().toLowerCase();
        displayName = String(meJson.displayName || '').trim();
      }

      if (!accountEmail) {
        throw new Error('Could not determine connected calendar email address.');
      }

      let saveRes = await callAppsScriptPost('tracker.calendar.saveConnection', {
        token: pending.trackerToken,
        provider: pending.provider,
        accountEmail,
        displayName,
        accessToken,
        refreshToken,
        expiresIn,
        scopes,
      });

      if (
        !saveRes.success &&
        (saveRes.code === 'UNKNOWN_ACTION' ||
          String(saveRes.message || '').startsWith('Unsupported tracker action:'))
      ) {
        const authCheck = await verifyTrackerSession(pending.trackerToken, ['Admin', 'Recruiter']);
        if (!authCheck.ok || !authCheck.userId || !authCheck.role) {
          throw new Error(authCheck.message || 'Authentication expired.');
        }
        const actor: VerifiedTrackerActor = {
          userId: authCheck.userId,
          name: authCheck.name || accountEmail,
          email: authCheck.email || accountEmail,
          role: authCheck.role,
        };
        const data = await dispatchInterviewAutomationFallback({
          action: 'tracker.calendar.saveConnection',
          body: {
            provider: pending.provider,
            accountEmail,
            displayName,
            accessToken,
            refreshToken,
            expiresIn,
            scopes,
          },
          token: pending.trackerToken,
          actor,
          appsScriptEndpoint: APPS_SCRIPT_ENDPOINT,
          ai: getGeminiClient(),
        });
        saveRes = { success: true, data };
      }

      if (!saveRes.success) {
        throw new Error(saveRes.message || 'Unable to store calendar connection.');
      }

      res.send(
        renderOAuthCallbackHtml({
          success: true,
          provider: pending.provider,
          accountEmail,
          message: `Connected ${pending.provider === 'google' ? 'Google Calendar' : 'Microsoft Outlook'} (${accountEmail}).`,
          expectedOrigin: pending.expectedOrigin,
        })
      );
    } catch (err) {
      res.status(500).send(
        renderOAuthCallbackHtml({
          success: false,
          provider: pending.provider,
          message: err instanceof Error ? err.message : 'Unable to complete calendar connection.',
          expectedOrigin: pending.expectedOrigin,
        })
      );
    }
  });

  app.post('/api/interview-automation/dispatch', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (!token) {
      res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }

    const authCheck = await verifyTrackerSession(token, ['Admin', 'Recruiter']);
    if (!authCheck.ok || !authCheck.userId || !authCheck.role) {
      res.status(authCheck.status).json({
        success: false,
        code: authCheck.code,
        message: authCheck.message,
      });
      return;
    }

    const rawBody = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const action = cleanInput(rawBody.action, 80);
    if (
      !action.startsWith('tracker.calendar.') &&
      !action.startsWith('tracker.schedule.') &&
      !action.startsWith('tracker.followup.') &&
      !action.startsWith('tracker.chatbot.')
    ) {
      res.status(400).json({
        success: false,
        code: 'UNKNOWN_ACTION',
        message: `Unsupported tracker action: ${action}`,
      });
      return;
    }

    const actor: VerifiedTrackerActor = {
      userId: authCheck.userId,
      name: authCheck.name || authCheck.email || 'User',
      email: authCheck.email || '',
      role: authCheck.role,
    };

    try {
      const data = await dispatchInterviewAutomationFallback({
        action,
        body: rawBody,
        token,
        actor,
        appsScriptEndpoint: APPS_SCRIPT_ENDPOINT,
        ai: getGeminiClient(),
      });
      res.json({ success: true, data });
    } catch (err) {
      if (err instanceof FallbackDispatchError) {
        res.status(err.status).json({
          success: false,
          code: err.code,
          message: err.message,
        });
        return;
      }
      res.status(502).json({
        success: false,
        code: 'TRACKER_ERROR',
        message: err instanceof Error ? err.message : 'Unable to process interview automation action.',
      });
    }
  });

  app.post('/api/chatbot/reply', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (!token) {
      res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }

    const authCheck = await verifyTrackerSession(token, ['Admin', 'Recruiter']);
    if (!authCheck.ok || !authCheck.userId || !authCheck.role) {
      res.status(authCheck.status).json({ success: false, code: authCheck.code, message: authCheck.message });
      return;
    }

    const body = (req.body || {}) as {
      submissionId?: unknown;
      question?: unknown;
      channel?: unknown;
      sendToCandidate?: unknown;
    };
    const submissionId = cleanInput(body.submissionId, 80);
    const question = cleanInput(body.question, 1500);
    const channel = cleanInput(body.channel, 20).toLowerCase() || 'chatbot';
    const sendToCandidate = Boolean(body.sendToCandidate);

    if (!submissionId || !question) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'submissionId and question are required.',
      });
      return;
    }

    const actor: VerifiedTrackerActor = {
      userId: authCheck.userId,
      name: authCheck.name || authCheck.email || 'User',
      email: authCheck.email || '',
      role: authCheck.role,
    };

    try {
      let useFallback = false;
      let ctxRes = await callAppsScriptPost<{
        context?: Record<string, unknown>;
        conversation?: { aiPaused?: boolean; takenOverBy?: string; escalated?: boolean };
      }>('tracker.chatbot.getContext', { token, submissionId });

      if (
        !ctxRes.success &&
        (ctxRes.code === 'UNKNOWN_ACTION' ||
          String(ctxRes.message || '').startsWith('Unsupported tracker action:'))
      ) {
        useFallback = true;
        const fbCtx = (await dispatchInterviewAutomationFallback({
          action: 'tracker.chatbot.getContext',
          body: { submissionId },
          token,
          actor,
          appsScriptEndpoint: APPS_SCRIPT_ENDPOINT,
          ai: getGeminiClient(),
        })) as {
          context?: Record<string, unknown>;
          conversation?: { aiPaused?: boolean; takenOverBy?: string; escalated?: boolean };
        };
        ctxRes = { success: true, data: fbCtx };
      }

      if (!ctxRes.success || !ctxRes.data?.context) {
        res.status(404).json({
          success: false,
          code: ctxRes.code || 'NOT_FOUND',
          message: ctxRes.message || 'Unable to load candidate record.',
        });
        return;
      }

      const conv = ctxRes.data.conversation || {};
      let aiReplyOverride = '';
      const ai = getGeminiClient();

      if (!conv.aiPaused && !conv.takenOverBy && ai) {
        try {
          const interaction = await ai.interactions.create({
            model: 'gemini-helium',
            system_instruction:
              'You are the Credence TA360 recruitment follow-up assistant. ' +
              'Answer strictly and ONLY from the VERIFIED_TA360_RECORD JSON provided. ' +
              'CRITICAL RULES: Never invent, guess, or promise interview results, feedback, selection outcomes, dates, or offer updates. ' +
              'Only state an offer as sent or accepted if publicOfferStatus is "Sent" or "Accepted". ' +
              'If selectionStatus is "Pending" or information is missing, politely state it is currently under review and will be shared by the recruiter once finalized. ' +
              'Keep replies concise (2-4 plain-text sentences).',
            input: `VERIFIED_TA360_RECORD:\n${JSON.stringify(ctxRes.data.context)}\n\nCANDIDATE QUESTION:\n${question}`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          });
          aiReplyOverride = (interaction.output_text ?? '').trim();
        } catch {
          // Fall back cleanly to deterministic / Apps Script handler below
          aiReplyOverride = '';
        }
      }

      if (useFallback) {
        const askData = await dispatchInterviewAutomationFallback({
          action: 'tracker.chatbot.ask',
          body: {
            submissionId,
            question,
            channel,
            sendToCandidate,
            aiReplyOverride: aiReplyOverride || undefined,
          },
          token,
          actor,
          appsScriptEndpoint: APPS_SCRIPT_ENDPOINT,
          ai,
        });
        res.json({ success: true, data: askData });
        return;
      }

      const askRes = await callAppsScriptPost('tracker.chatbot.ask', {
        token,
        submissionId,
        question,
        channel,
        sendToCandidate,
        aiReplyOverride: aiReplyOverride || undefined,
      });

      if (!askRes.success) {
        res.status(400).json({
          success: false,
          code: askRes.code || 'CHATBOT_ERROR',
          message: askRes.message || 'Unable to process follow-up reply.',
        });
        return;
      }

      res.json({ success: true, data: askRes.data });
    } catch (err) {
      if (err instanceof FallbackDispatchError) {
        res.status(err.status).json({
          success: false,
          code: err.code,
          message: err.message,
        });
        return;
      }
      res.status(502).json({
        success: false,
        code: 'CHATBOT_FAILED',
        message: err instanceof Error ? err.message : 'Unable to generate AI follow-up reply.',
      });
    }
  });

  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = String(req.query['hub.mode'] || '');
    const verifyToken = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const configured = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();

    if (mode === 'subscribe' && configured && verifyToken === configured) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  });

  app.post('/api/whatsapp/webhook', (_req: Request, res: Response) => {
    // Acknowledge Meta WhatsApp Cloud API delivery receipts/webhooks cleanly
    res.sendStatus(200);
  });

  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(ROBOTS_TXT_CONTENT);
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
      req.path !== '/robots.txt' &&
      !isStaticAssetPath(req.path)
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
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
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
