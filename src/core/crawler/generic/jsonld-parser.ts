import type { JsonLdJobPosting } from '../types/generic';

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asText(val: unknown): string | null {
  if (typeof val === 'string') {
    const t = val.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  if (Array.isArray(val)) {
    const parts = val.map((item) => asText(item)).filter((v): v is string => v !== null);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  const obj = asRecord(val);
  if (obj) {
    return (
      asText(obj.name) ??
      asText(obj.value) ??
      asText(obj.text) ??
      asText(obj.description) ??
      asText(obj.credentialCategory) ??
      null
    );
  }
  return null;
}

function isJobPostingType(typeVal: unknown): boolean {
  if (typeof typeVal === 'string') {
    return typeVal === 'JobPosting' || typeVal.endsWith('/JobPosting');
  }
  if (Array.isArray(typeVal)) {
    return typeVal.some((t) => isJobPostingType(t));
  }
  return false;
}

function resolveMaybeRelativeUrl(raw: string | null, pageUrl: string): string | null {
  if (!raw) return null;
  try {
    const resolved = new URL(raw, pageUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractLocationParts(rawLoc: unknown): { location: string | null; country: string | null } {
  const firstLoc = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
  if (typeof firstLoc === 'string') {
    return { location: firstLoc.trim() || null, country: null };
  }
  const locObj = asRecord(firstLoc);
  if (!locObj) return { location: null, country: null };

  const addressObj = asRecord(locObj.address) ?? locObj;
  const locality = asText(addressObj.addressLocality);
  const region = asText(addressObj.addressRegion);
  const country = asText(addressObj.addressCountry);
  const name = asText(locObj.name);

  const formatted = [locality, region, country].filter(Boolean).join(', ') || name;
  return {
    location: formatted || null,
    country,
  };
}

function extractSalaryText(rawSalary: unknown): string | null {
  if (typeof rawSalary === 'string') return rawSalary.trim() || null;
  const obj = asRecord(rawSalary);
  if (!obj) return null;

  const currency = asText(obj.currency) ?? '';
  const valObj = asRecord(obj.value);
  if (valObj) {
    const min = asText(valObj.minValue);
    const max = asText(valObj.maxValue);
    const exact = asText(valObj.value);
    const unit = asText(valObj.unitText) ?? '';
    const range = min && max ? `${min}-${max}` : exact ?? min ?? max;
    if (range) {
      return `${currency} ${range} ${unit}`.replace(/\s+/g, ' ').trim();
    }
  }
  return asText(obj.value);
}

function extractIdentifier(rawId: unknown): string | null {
  if (typeof rawId === 'string' || typeof rawId === 'number') {
    return String(rawId).trim() || null;
  }
  const obj = asRecord(rawId);
  if (obj) {
    return asText(obj.value) ?? asText(obj.name);
  }
  return null;
}

function collectJobPostingObjects(node: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJobPostingObjects(item, out);
    }
    return;
  }

  const obj = asRecord(node);
  if (!obj) return;

  if (isJobPostingType(obj['@type'])) {
    out.push(obj);
  }

  if (Array.isArray(obj['@graph'])) {
    collectJobPostingObjects(obj['@graph'], out);
  }
}

export interface JsonLdParseResult {
  postings: JsonLdJobPosting[];
  malformedBlocks: number;
  nonJobBlocks: number;
}

/**
 * Parses Schema.org JobPosting objects from JSON-LD script payloads safely.
 * Handles single objects, arrays, @graph wrappers, relative URLs, and malformed JSON.
 */
export function parseJobPostingJsonLd(
  rawScripts: readonly string[],
  pageUrl: string,
): JsonLdParseResult {
  const postings: JsonLdJobPosting[] = [];
  let malformedBlocks = 0;
  let nonJobBlocks = 0;

  for (const raw of rawScripts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      malformedBlocks++;
      continue;
    }

    const foundObjects: Record<string, unknown>[] = [];
    collectJobPostingObjects(parsed, foundObjects);

    if (foundObjects.length === 0) {
      nonJobBlocks++;
      continue;
    }

    for (const obj of foundObjects) {
      const org = asRecord(obj.hiringOrganization);
      const loc = extractLocationParts(obj.jobLocation);
      const applicantLoc = extractLocationParts(obj.applicantLocationRequirements);
      const rawUrl = asText(obj.url) ?? asText(obj.sameAs);

      let expText = asText(obj.experienceRequirements);
      const expObj = asRecord(obj.experienceRequirements);
      if (!expText && expObj && typeof expObj.monthsOfExperience === 'number') {
        expText = `${expObj.monthsOfExperience} months`;
      }

      postings.push({
        title: asText(obj.title),
        descriptionHtmlOrText: asText(obj.description),
        identifier: extractIdentifier(obj.identifier),
        url: resolveMaybeRelativeUrl(rawUrl, pageUrl),
        datePosted: asText(obj.datePosted),
        validThrough: asText(obj.validThrough),
        employmentType: asText(obj.employmentType),
        hiringOrganizationName: org ? asText(org.name) : asText(obj.hiringOrganization),
        department: asText(obj.occupationalCategory) ?? asText(obj.industry),
        location: loc.location,
        country: loc.country ?? applicantLoc.country,
        applicantLocationRequirements: applicantLoc.location ?? applicantLoc.country,
        jobLocationType: asText(obj.jobLocationType),
        baseSalary: extractSalaryText(obj.baseSalary ?? obj.estimatedSalary),
        experienceRequirements: expText,
        educationRequirements: asText(obj.educationRequirements),
        qualifications: asText(obj.qualifications),
        responsibilities: asText(obj.responsibilities),
        skills: asText(obj.skills),
      });
    }
  }

  return { postings, malformedBlocks, nonJobBlocks };
}
