import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import mammoth from "mammoth";
import { z } from "zod";
import { postgres } from "../db/postgres";
import { generateEmbeddings } from "../knowledge/embeddings";
import { clearRatesCache } from "../knowledge/hybridRetriever";

const sourceDocuments = [
  { basename: "CASA_TD_KB", sourceDoc: "CASA + TD KB" },
  { basename: "Assets_KB", sourceDoc: "Assets KB" },
  { basename: "MF_HI_LI_3in1_KB", sourceDoc: "MF, HI, LI & 3-in-1 KB" },
] as const;

const supportedExtensions = new Set([".pdf", ".docx", ".txt"]);
const chunkTokenLimit = 450;
const chunkTokenOverlap = 60;
const effectiveDate = "2026-04-23";
const headingMinorWords = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "via",
  "with",
]);
const backendRoot = path.resolve(__dirname, "../..");
const repositoryRoot = path.resolve(backendRoot, "..");
const knowledgeDirectory = path.join(repositoryRoot, "data", "kb");

const rateRowSchema = z
  .object({
    category: z.string().trim().min(1),
    product_name: z.string().trim().min(1),
    tenure_or_slab: z.string().trim().nullable().optional(),
    rate_percent: z.number().finite().nullable().optional(),
    senior_citizen_rate: z.number().finite().nullable().optional(),
    charges_or_notes: z.string().trim().nullable().optional(),
  })
  .strict()
  .transform((row) => ({
    category: row.category,
    product_name: row.product_name,
    tenure_or_slab: row.tenure_or_slab ?? null,
    rate_percent: row.rate_percent ?? null,
    senior_citizen_rate: row.senior_citizen_rate ?? null,
    charges_or_notes: row.charges_or_notes ?? null,
  }));

const ratesSchema = z
  .array(rateRowSchema)
  .min(1)
  .refine(
    (rows) =>
      rows.every((row) =>
        Object.values(row).every(
          (value) =>
            typeof value !== "string" || !/\bTODO\b/i.test(value),
        ),
      ),
    "Replace every TODO placeholder with structured rate data",
  );

type RateRow = z.infer<typeof rateRowSchema>;

interface KnowledgeChunk {
  section: string;
  content: string;
  embedding?: number[];
}

interface SectionBlock {
  section: string;
  content: string;
}

const pdfExtractor = `
const fs = require("node:fs");
const pdfParse = require("pdf-parse");
pdfParse(fs.readFileSync(process.argv[1]), { version: "v2.0.550" })
  .then(({ text }) => process.stdout.write(text))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "PDF extraction failed");
    process.exitCode = 1;
  });
`;

function isHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }
  const markdownHeading = /^#{1,6}\s+(.+)$/.exec(trimmed);
  if (markdownHeading) {
    return markdownHeading[1].trim();
  }
  if (
    /^\d+(?:\.\d+)*[.)]?\s+\S/.test(trimmed) &&
    trimmed.length <= 160
  ) {
    return trimmed;
  }
  if (
    trimmed.length <= 100 &&
    trimmed.split(/\s+/u).length <= 12 &&
    !/[.!?]$/u.test(trimmed) &&
    /[\p{Lu}]/u.test(trimmed) &&
    trimmed.toLocaleUpperCase() === trimmed
  ) {
    return trimmed;
  }
  const words = trimmed.match(/[\p{L}\p{N}][\p{L}\p{N}'’/-]*/gu) ?? [];
  if (
    trimmed.length <= 100 &&
    words.length <= 12 &&
    !/[.!?;]$/u.test(trimmed) &&
    words.length > 0 &&
    words.every((word, index) => {
      const firstCharacter = [...word][0];
      return (
        index === 0 ||
        headingMinorWords.has(word.toLocaleLowerCase()) ||
        firstCharacter === firstCharacter.toLocaleUpperCase()
      );
    })
  ) {
    return trimmed;
  }
  return null;
}

function sectionBlocks(text: string): SectionBlock[] {
  const blocks: SectionBlock[] = [];
  let section = "General";
  let lines: string[] = [];

  const flush = () => {
    const content = lines.join("\n").trim();
    if (content) {
      blocks.push({ section, content });
    }
    lines = [];
  };

  for (const line of text.split(/\r?\n/u)) {
    const heading = isHeading(line);
    if (heading) {
      flush();
      section = heading;
    } else if (line.trim()) {
      lines.push(line.trim());
    }
  }
  flush();
  return blocks;
}

function chunkText(text: string): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];
  const step = chunkTokenLimit - chunkTokenOverlap;
  for (const block of sectionBlocks(text)) {
    const tokens = block.content.split(/\s+/u);
    for (let start = 0; start < tokens.length; start += step) {
      const content = tokens.slice(start, start + chunkTokenLimit).join(" ");
      if (content) {
        chunks.push({ section: block.section, content });
      }
    }
  }
  return chunks;
}

async function findSourceFile(basename: string): Promise<string> {
  let entries: string[];
  try {
    entries = await fs.readdir(knowledgeDirectory);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new Error(
        `Missing knowledge file: data/kb/${basename}.{pdf,docx,txt}`,
      );
    }
    throw error;
  }
  const matches = entries
    .filter((entry) => {
      const parsed = path.parse(entry);
      return (
        parsed.name.toLowerCase() === basename.toLowerCase() &&
        supportedExtensions.has(parsed.ext.toLowerCase())
      );
    })
    .map((entry) => path.join(knowledgeDirectory, entry));

  if (matches.length === 0) {
    throw new Error(
      `Missing knowledge file: data/kb/${basename}.{pdf,docx,txt}`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple supported files found for data/kb/${basename}: ${matches
        .map((filePath) => path.basename(filePath))
        .join(", ")}`,
    );
  }
  return matches[0];
}

async function extractText(filePath: string): Promise<string> {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".txt") {
    return fs.readFile(filePath, "utf8");
  }
  if (extension === ".docx") {
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value;
  }
  if (extension === ".pdf") {
    const result = spawnSync(
      process.execPath,
      ["-e", pdfExtractor, filePath],
      {
        cwd: backendRoot,
        encoding: "utf8",
        maxBuffer: 50 * 1024 * 1024,
        timeout: 120_000,
      },
    );
    if (result.error) {
      throw new Error(
        `Could not parse PDF ${path.basename(filePath)}: ${result.error.message}`,
      );
    }
    if (result.status !== 0) {
      const detail = result.stderr.trim();
      throw new Error(
        `Could not parse PDF ${path.basename(filePath)}${detail ? `: ${detail}` : ""}`,
      );
    }
    return result.stdout;
  }
  throw new Error(`Unsupported knowledge file extension: ${extension}`);
}

async function loadRates(): Promise<RateRow[]> {
  const ratesPath = path.join(knowledgeDirectory, "rates_structured.json");
  let contents: string;
  try {
    contents = await fs.readFile(ratesPath, "utf8");
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new Error(
        "Required structured rates file is missing: data/kb/rates_structured.json",
      );
    }
    throw error;
  }

  let rawRates: unknown;
  try {
    rawRates = JSON.parse(contents);
  } catch {
    throw new Error("Invalid JSON in data/kb/rates_structured.json");
  }
  const parsed = ratesSchema.safeParse(rawRates);
  if (!parsed.success) {
    throw new Error(
      `Invalid data/kb/rates_structured.json: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}`,
    );
  }
  return parsed.data;
}

function normalizeForMatch(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function findPdfRateLine(row: RateRow, lines: string[]): string | undefined {
  const identifiers = [row.tenure_or_slab, row.product_name].filter(
    (value): value is string => Boolean(value),
  );
  for (const identifier of identifiers) {
    const normalizedIdentifier = normalizeForMatch(identifier);
    const match = lines.find(
      (line) =>
        line.includes("%") &&
        normalizeForMatch(line).includes(normalizedIdentifier),
    );
    if (match) {
      return match;
    }
  }
  return undefined;
}

function parsePercentages(line: string): number[] {
  return [...line.matchAll(/(\d+(?:\.\d+)?)\s*%/gu)].map((match) =>
    Number(match[1]),
  );
}

function formatRate(value: number | null): string {
  return value === null ? "null" : `${value}%`;
}

function compareRatesWithPdf(rows: RateRow[], pdfText: string): void {
  const lines = pdfText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const differences: string[] = [];

  for (const row of rows) {
    const line = findPdfRateLine(row, lines);
    const label = [
      row.category,
      row.product_name,
      row.tenure_or_slab,
    ]
      .filter(Boolean)
      .join(" | ");
    if (!line) {
      differences.push(`${label}: no comparable rate row found in PDF`);
      continue;
    }

    const pdfRates = parsePercentages(line);
    const expectedRates = [
      { field: "rate_percent", value: row.rate_percent, index: 0 },
      {
        field: "senior_citizen_rate",
        value: row.senior_citizen_rate,
        index: 1,
      },
    ];
    for (const expected of expectedRates) {
      if (expected.value === null) {
        continue;
      }
      const pdfRate = pdfRates[expected.index];
      if (pdfRate === undefined || Math.abs(pdfRate - expected.value) > 0.0005) {
        differences.push(
          `${label} (${expected.field}): JSON=${formatRate(expected.value)}, PDF=${formatRate(pdfRate ?? null)}`,
        );
      }
    }
  }

  console.log("Rates PDF comparison:");
  if (differences.length === 0) {
    console.log("No differences found for comparable structured rates.");
    return;
  }
  for (const difference of differences) {
    console.log(`DIFF: ${difference}`);
  }
}

async function embedChunks(chunks: KnowledgeChunk[]): Promise<void> {
  const embeddings = await generateEmbeddings(
    chunks.map((chunk) => chunk.content),
  );
  if (embeddings.length !== chunks.length) {
    throw new Error("Embedding count did not match knowledge chunk count");
  }
  chunks.forEach((chunk, index) => {
    chunk.embedding = embeddings[index];
  });
}

async function replaceKnowledgeData(
  client: PoolClient,
  documents: { sourceDoc: string; chunks: KnowledgeChunk[] }[],
  rates: RateRow[],
): Promise<void> {
  await client.query("BEGIN");
  try {
    for (const document of documents) {
      await client.query(
        "DELETE FROM kb_chunks WHERE source_doc = $1",
        [document.sourceDoc],
      );
      for (const chunk of document.chunks) {
        if (!chunk.embedding) {
          throw new Error("Knowledge chunk is missing its embedding");
        }
        await client.query(
          `INSERT INTO kb_chunks (source_doc, section, content, embedding)
           VALUES ($1, $2, $3, $4::vector)`,
          [
            document.sourceDoc,
            chunk.section,
            chunk.content,
            `[${chunk.embedding.join(",")}]`,
          ],
        );
      }
    }

    await client.query(
      "DELETE FROM rates_table WHERE effective_date = $1",
      [effectiveDate],
    );
    for (const rate of rates) {
      await client.query(
        `INSERT INTO rates_table (
           effective_date, category, product_name, tenure_or_slab,
           rate_percent, senior_citizen_rate, charges_or_notes, source_doc
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          effectiveDate,
          rate.category,
          rate.product_name,
          rate.tenure_or_slab,
          rate.rate_percent,
          rate.senior_citizen_rate,
          rate.charges_or_notes,
          "Rates at a Glance",
        ],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function printRowCounts(): Promise<void> {
  const sourceNames = sourceDocuments.map(({ sourceDoc }) => sourceDoc);
  const chunkCounts = await postgres.query<{
    source_doc: string;
    row_count: string;
  }>(
    `SELECT source_doc, COUNT(*) AS row_count
     FROM kb_chunks
     WHERE source_doc = ANY($1::text[])
     GROUP BY source_doc`,
    [sourceNames],
  );
  const countsBySource = new Map(
    chunkCounts.rows.map((row) => [row.source_doc, Number(row.row_count)]),
  );
  console.log("kb_chunks row counts:");
  for (const sourceDoc of sourceNames) {
    console.log(`${sourceDoc}: ${countsBySource.get(sourceDoc) ?? 0}`);
  }

  const ratesCount = await postgres.query<{ row_count: string }>(
    "SELECT COUNT(*) AS row_count FROM rates_table",
  );
  console.log(`rates_table: ${Number(ratesCount.rows[0]?.row_count ?? 0)}`);
}

export async function ingestKnowledgeBase(): Promise<void> {
  const rates = await loadRates();
  const files = await Promise.all(
    sourceDocuments.map(async ({ basename, sourceDoc }) => ({
      sourceDoc,
      filePath: await findSourceFile(basename),
    })),
  );
  const ratesPdfPath = path.join(knowledgeDirectory, "Rates_at_Glance.pdf");
  try {
    await fs.access(ratesPdfPath);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      throw new Error("Missing required rates PDF: data/kb/Rates_at_Glance.pdf");
    }
    throw error;
  }

  const documents: { sourceDoc: string; chunks: KnowledgeChunk[] }[] = [];
  for (const file of files) {
    const text = await extractText(file.filePath);
    const chunks = chunkText(text);
    if (chunks.length === 0) {
      throw new Error(`No readable text in ${path.basename(file.filePath)}`);
    }
    await embedChunks(chunks);
    documents.push({ sourceDoc: file.sourceDoc, chunks });
  }

  const ratesPdfText = await extractText(ratesPdfPath);
  compareRatesWithPdf(rates, ratesPdfText);

  const client = await postgres.connect();
  try {
    await replaceKnowledgeData(client, documents, rates);
  } finally {
    client.release();
  }
  clearRatesCache();
  await printRowCounts();
}

async function main(): Promise<void> {
  try {
    await ingestKnowledgeBase();
  } catch (error) {
    console.error(
      "Knowledge-base ingestion failed:",
      error instanceof Error ? error.message : "UnknownError",
    );
    process.exitCode = 1;
  } finally {
    await postgres.end();
  }
}

if (require.main === module) {
  void main();
}
