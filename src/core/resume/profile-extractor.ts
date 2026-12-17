import { createRequestId } from '../messaging/validator';
import type {
  AcademicScoreValue,
  CandidateProfileFields,
  ExperienceDurationValue,
  ExperienceEntry,
  ExtractedField,
  ParsedDocument,
  ParsedLine,
  ProjectDescriptionEntry,
  ProjectTechnologiesEntry,
  ProjectTitleEntry,
  ResumeParsePayload,
  SkillEvidenceEntry,
} from '../types/resume';
import {
  AMBIGUOUS_SKILL_PREFIX_REGEX,
  matchSkillsInText,
  type SkillCategoryKey,
} from './skill-catalog';

type SectionType =
  | 'header'
  | 'summary'
  | 'education'
  | 'skills'
  | 'projects'
  | 'internship'
  | 'experience'
  | 'certifications'
  | 'achievements'
  | 'other';

interface SectionBlock {
  section: SectionType;
  heading: string;
  lines: ParsedLine[];
}

function unknownField<T>(): ExtractedField<T> {
  return {
    status: 'unknown',
    value: null,
    provenance: {
      excerpt: null,
      pageNumber: null,
      location: null,
      confidence: 'none',
      reviewStatus: 'auto_extracted',
    },
  };
}

function foundField<T>(
  value: T,
  excerpt: string,
  pageNumber: number | null,
  location: string,
  confidence: 'high' | 'medium' | 'low',
): ExtractedField<T> {
  return {
    status: 'found',
    value,
    provenance: {
      excerpt: excerpt.slice(0, 280),
      pageNumber,
      location,
      confidence,
      reviewStatus: confidence === 'low' ? 'uncertain' : 'auto_extracted',
    },
  };
}

function classifySectionHeading(lineText: string): SectionType | null {
  const normalized = lineText
    .replace(/[:\-–—_]+$/g, '')
    .trim()
    .toLowerCase();

  if (normalized.length === 0 || normalized.length > 48) {
    return null;
  }

  if (/^(professional\s+)?(summary|profile|objective|about(\s+me)?)$/.test(normalized)) {
    return 'summary';
  }
  if (/^(education|academic\s+background|academics|qualifications)$/.test(normalized)) {
    return 'education';
  }
  if (/^(technical\s+)?(skills|core\s+competencies|tech\s+stack|technologies)$/.test(normalized)) {
    return 'skills';
  }
  if (/^(academic\s+|personal\s+|key\s+)?projects$/.test(normalized)) {
    return 'projects';
  }
  if (/^(internships?|internship\s+experience)$/.test(normalized)) {
    return 'internship';
  }
  if (/^((work|professional)\s+)?experience$|^employment(\s+history)?$/.test(normalized)) {
    return 'experience';
  }
  if (/^(certifications?|licenses?\s*(&|and)\s*certifications?)$/.test(normalized)) {
    return 'certifications';
  }
  if (/^(achievements?|honors?\s*(&|and)\s*awards?|awards?)$/.test(normalized)) {
    return 'achievements';
  }
  return null;
}

function splitIntoSections(lines: ParsedLine[]): SectionBlock[] {
  const sections: SectionBlock[] = [{ section: 'header', heading: 'Header', lines: [] }];

  for (const line of lines) {
    const detected = classifySectionHeading(line.text);
    if (detected) {
      sections.push({ section: detected, heading: line.text, lines: [] });
      continue;
    }
    const current = sections[sections.length - 1];
    if (current) {
      current.lines.push(line);
    }
  }

  return sections;
}

const KNOWN_COUNTRIES = [
  'India',
  'United States',
  'USA',
  'United Kingdom',
  'UK',
  'Canada',
  'Germany',
  'Australia',
  'Singapore',
  'Netherlands',
  'Ireland',
  'France',
  'Japan',
  'United Arab Emirates',
  'UAE',
];

function extractName(headerLines: ParsedLine[]): ExtractedField<string> {
  for (const line of headerLines.slice(0, 4)) {
    const text = line.text.trim();
    if (
      !text ||
      text.includes('@') ||
      /https?:\/\/|linkedin\.com|github\.com|\+?\d[\d\s\-()]{6,}/i.test(text)
    ) {
      continue;
    }
    // Name candidate: 2 to 4 alphabetic words, no digits
    const words = text.split(/\s+/);
    if (
      words.length >= 2 &&
      words.length <= 4 &&
      words.every((w) => /^[A-Z][A-Za-z'.-]+$/.test(w))
    ) {
      return foundField(text, text, line.pageNumber, line.location, 'high');
    }
  }
  return unknownField<string>();
}

function extractCountry(lines: ParsedLine[]): ExtractedField<string> {
  for (const line of lines.slice(0, 12)) {
    for (const country of KNOWN_COUNTRIES) {
      const rx = new RegExp(`(?<![A-Za-z])${country}(?![A-Za-z])`, 'i');
      if (rx.test(line.text)) {
        const canonical =
          country === 'USA'
            ? 'United States'
            : country === 'UK'
              ? 'United Kingdom'
              : country === 'UAE'
                ? 'United Arab Emirates'
                : country;
        return foundField(canonical, line.text, line.pageNumber, line.location, 'medium');
      }
    }
  }
  return unknownField<string>();
}

function extractEducationFields(educationLines: ParsedLine[]): {
  university: ExtractedField<string>;
  degree: ExtractedField<string>;
  branchOrSpecialization: ExtractedField<string>;
  graduationYear: ExtractedField<number>;
  cgpaOrPercentage: ExtractedField<AcademicScoreValue>;
} {
  if (educationLines.length === 0) {
    return {
      university: unknownField(),
      degree: unknownField(),
      branchOrSpecialization: unknownField(),
      graduationYear: unknownField(),
      cgpaOrPercentage: unknownField(),
    };
  }

  let university = unknownField<string>();
  let degree = unknownField<string>();
  let branch = unknownField<string>();
  let graduationYear = unknownField<number>();
  let cgpaOrPercentage = unknownField<AcademicScoreValue>();

  for (const line of educationLines) {
    const text = line.text;

    if (university.status === 'unknown') {
      if (/(university|institute\s+of\s+technology|college|iit|nit|iiit|bits|polytechnic)/i.test(text)) {
        const cleanUni = text.split(/\s*[|•]\s*/)[0]?.trim() ?? text;
        university = foundField(cleanUni, text, line.pageNumber, line.location, 'high');
      }
    }

    if (degree.status === 'unknown') {
      const degMatch = text.match(
        /\b(B\.?\s?Tech|B\.?\s?E\.?|Bachelor(?:'s)?\s+of\s+(?:Technology|Engineering|Science|Computer\s+Applications)|M\.?\s?Tech|M\.?\s?S\.?|Master(?:'s)?\s+of\s+(?:Technology|Science|Computer\s+Applications)|BCA|MCA|B\.?\s?Sc|M\.?\s?Sc|Ph\.?\s?D)\b/i,
      );
      if (degMatch) {
        degree = foundField(degMatch[0].trim(), text, line.pageNumber, line.location, 'high');
      }
    }

    if (branch.status === 'unknown') {
      const branchMatch = text.match(
        /\b(Computer\s+Science(?:\s*(?:&|and)\s*Engineering)?|Information\s+Technology|Electronics(?:\s*(?:&|and)\s*Communication)?|Data\s+Science|Artificial\s+Intelligence|Software\s+Engineering|Mechanical\s+Engineering|Electrical\s+Engineering|CSE|ECE|IT)\b/i,
      );
      if (branchMatch) {
        branch = foundField(branchMatch[0].trim(), text, line.pageNumber, line.location, 'high');
      }
    }

    if (graduationYear.status === 'unknown') {
      const gradRangeMatch = text.match(/\b(?:20\d{2})\s*[-–—]\s*(20\d{2})\b/);
      const gradSingleMatch =
        text.match(/\b(?:graduat(?:ion|ing)|class\s+of|expected|passout)\D*(20\d{2})\b/i) ??
        text.match(/\b(20\d{2})\b/);
      const yearStr = gradRangeMatch?.[1] ?? gradSingleMatch?.[1];
      if (yearStr) {
        const yearNum = Number(yearStr);
        if (yearNum >= 1990 && yearNum <= 2035) {
          graduationYear = foundField(yearNum, text, line.pageNumber, line.location, 'high');
        }
      }
    }

    if (cgpaOrPercentage.status === 'unknown') {
      const cgpaMatch = text.match(/(?:CGPA|GPA)\s*[:\-]?\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(10(?:\.0)?|4(?:\.0)?))?/i);
      if (cgpaMatch?.[1]) {
        const numericValue = Number(cgpaMatch[1]);
        const rawScale = cgpaMatch[2];
        const scale: AcademicScoreValue['scale'] =
          rawScale?.startsWith('4') || (!rawScale && numericValue <= 4.0)
            ? 'cgpa4'
            : rawScale?.startsWith('10') || (!rawScale && numericValue <= 10.0)
              ? 'cgpa10'
              : 'unknown';
        cgpaOrPercentage = foundField(
          { raw: cgpaMatch[0].trim(), numericValue, scale },
          text,
          line.pageNumber,
          line.location,
          'high',
        );
      } else {
        const pctMatch = text.match(/(?:Percentage|Aggregate|Score|Marks)?\s*[:\-]?\s*(\d{2}(?:\.\d+)?)\s*%/i);
        if (pctMatch?.[1]) {
          cgpaOrPercentage = foundField(
            {
              raw: `${pctMatch[1]}%`,
              numericValue: Number(pctMatch[1]),
              scale: 'percentage',
            },
            text,
            line.pageNumber,
            line.location,
            'high',
          );
        }
      }
    }
  }

  return {
    university,
    degree,
    branchOrSpecialization: branch,
    graduationYear,
    cgpaOrPercentage,
  };
}

function parseDurationMonths(text: string): number | null {
  const explicitMonths = text.match(/(\d+(?:\.\d+)?)\s*(?:months?|mos?)\b/i);
  if (explicitMonths?.[1]) {
    return Math.round(Number(explicitMonths[1]));
  }
  const explicitYears = text.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\b/i);
  if (explicitYears?.[1]) {
    return Math.round(Number(explicitYears[1]) * 12);
  }
  return null;
}

function parseExperienceEntries(
  lines: ParsedLine[],
  isInternshipSection: boolean,
): ExperienceEntry[] {
  if (lines.length === 0) {
    return [];
  }

  const entries: ExperienceEntry[] = [];
  let current: ExperienceEntry | null = null;

  for (const line of lines) {
    const trimmed = line.text.trim();
    if (!trimmed) continue;

    const isBullet = /^[•\-*▪]/.test(trimmed);
    const hasHeaderMarker =
      !isBullet &&
      (/(?:\||—|–|@|\bat\b)/i.test(trimmed) ||
        /\b(intern|engineer|developer|analyst|consultant|trainee|associate|manager)\b/i.test(trimmed) ||
        /\b(20\d{2}|present|current|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(
          trimmed,
        ));

    if (!current || hasHeaderMarker) {
      if (current) {
        entries.push(current);
      }

      const parts = trimmed.split(/\s*(?:\||—|–|\bat\b)\s*/i).map((p) => p.trim());
      const role = parts[0] || trimmed;
      const organization = parts[1] || 'Unknown Organization';
      const durationMatch = trimmed.match(
        /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2}\s*[-–—]\s*(?:Present|Current|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2})|\d+\s*(?:months?|mos?|years?|yrs?))/i,
      );
      const durationText = durationMatch?.[0] ?? 'Unspecified duration';
      const months = parseDurationMonths(trimmed);
      const skills = matchSkillsInText(trimmed).map((s) => s.canonical);

      current = {
        id: `${isInternshipSection ? 'intern' : 'exp'}_${createRequestId().slice(0, 8)}`,
        role,
        organization,
        durationText,
        months,
        bullets: [],
        technologies: skills,
        pageNumber: line.pageNumber,
        excerpt: trimmed,
      };
    } else {
      const cleanBullet = trimmed.replace(/^[•\-*▪]\s*/, '');
      current.bullets.push(cleanBullet);
      const bulletSkills = matchSkillsInText(cleanBullet).map((s) => s.canonical);
      for (const s of bulletSkills) {
        if (!current.technologies.includes(s)) {
          current.technologies.push(s);
        }
      }
      current.excerpt = `${current.excerpt} | ${cleanBullet}`.slice(0, 280);
    }
  }

  if (current) {
    entries.push(current);
  }

  return entries;
}

function parseProjects(projectLines: ParsedLine[]): {
  titles: ProjectTitleEntry[];
  descriptions: ProjectDescriptionEntry[];
  technologies: ProjectTechnologiesEntry[];
} {
  if (projectLines.length === 0) {
    return { titles: [], descriptions: [], technologies: [] };
  }

  const projects: Array<{
    id: string;
    title: string;
    descParts: string[];
    techs: Set<string>;
    pageNumber: number | null;
  }> = [];

  for (const line of projectLines) {
    const trimmed = line.text.trim();
    if (!trimmed) continue;

    const isBullet = /^[•\-*▪]/.test(trimmed);
    const isTechLine = /^(?:tech(?:\s*stack)?|technologies|tools|stack)\s*[:\-]/i.test(trimmed);

    if (!isBullet && !isTechLine && (projects.length === 0 || trimmed.length <= 90)) {
      const splitTitle = trimmed.split(/\s*(?:\||—|–|:)\s*/);
      const title = (splitTitle[0] ?? trimmed).trim();
      const rest = splitTitle.slice(1).join(' — ').trim();
      const id = `proj_${createRequestId().slice(0, 8)}`;
      const techs = new Set(matchSkillsInText(trimmed).map((s) => s.canonical));

      projects.push({
        id,
        title,
        descParts: rest ? [rest] : [],
        techs,
        pageNumber: line.pageNumber,
      });
      continue;
    }

    const active = projects[projects.length - 1];
    if (active) {
      const cleanLine = trimmed.replace(/^[•\-*▪]\s*/, '');
      active.descParts.push(cleanLine);
      for (const hit of matchSkillsInText(cleanLine)) {
        active.techs.add(hit.canonical);
      }
    }
  }

  const titles: ProjectTitleEntry[] = [];
  const descriptions: ProjectDescriptionEntry[] = [];
  const technologies: ProjectTechnologiesEntry[] = [];

  for (const p of projects) {
    const fullDesc = p.descParts.join(' ').trim();
    titles.push({ id: p.id, title: p.title });
    descriptions.push({
      projectId: p.id,
      title: p.title,
      description: fullDesc || p.title,
      pageNumber: p.pageNumber,
      excerpt: `${p.title}: ${fullDesc}`.slice(0, 280),
    });
    technologies.push({
      projectId: p.id,
      title: p.title,
      technologies: Array.from(p.techs),
    });
  }

  return { titles, descriptions, technologies };
}

function parseBulletList(lines: ParsedLine[]): string[] {
  return lines
    .map((l) => l.text.replace(/^[•\-*▪]\s*/, '').trim())
    .filter((t) => t.length > 0);
}

/**
 * Extracts strictly the 23 candidate profile fields and builds the 4-category
 * Skill Evidence Ledger without fabricating values or upgrading claimed skills.
 */
export function extractCandidateProfileAndLedger(
  parsedDoc: ParsedDocument,
): ResumeParsePayload {
  const sections = splitIntoSections(parsedDoc.lines);

  const headerLines = sections.filter((s) => s.section === 'header').flatMap((s) => s.lines);
  const educationLines = sections.filter((s) => s.section === 'education').flatMap((s) => s.lines);
  const skillsLines = sections.filter((s) => s.section === 'skills').flatMap((s) => s.lines);
  const projectLines = sections.filter((s) => s.section === 'projects').flatMap((s) => s.lines);
  const internshipLines = sections
    .filter((s) => s.section === 'internship')
    .flatMap((s) => s.lines);
  const experienceLines = sections
    .filter((s) => s.section === 'experience')
    .flatMap((s) => s.lines);
  const certLines = sections
    .filter((s) => s.section === 'certifications')
    .flatMap((s) => s.lines);
  const achievementLines = sections
    .filter((s) => s.section === 'achievements')
    .flatMap((s) => s.lines);

  const name = extractName(headerLines);
  const country = extractCountry([...headerLines, ...educationLines]);
  const edu = extractEducationFields(educationLines);

  // Separate internships appearing inside an Experience section if title explicitly says "Intern"
  const rawExperienceEntries = parseExperienceEntries(experienceLines, false);
  const separatedInternships = rawExperienceEntries.filter((e) => /\bintern\b/i.test(e.role));
  const fullTimeExperience = rawExperienceEntries.filter((e) => !/\bintern\b/i.test(e.role));
  const explicitInternships = parseExperienceEntries(internshipLines, true);
  const allInternships = [...explicitInternships, ...separatedInternships];

  const internshipField =
    allInternships.length > 0
      ? foundField(
          allInternships,
          allInternships[0]?.excerpt ?? '',
          allInternships[0]?.pageNumber ?? null,
          'Internship Experience',
          'high',
        )
      : unknownField<ExperienceEntry[]>();

  const professionalField =
    fullTimeExperience.length > 0
      ? foundField(
          fullTimeExperience,
          fullTimeExperience[0]?.excerpt ?? '',
          fullTimeExperience[0]?.pageNumber ?? null,
          'Professional Experience',
          'high',
        )
      : unknownField<ExperienceEntry[]>();

  // Professional duration strictly excludes internships.
  let totalProfExpField = unknownField<ExperienceDurationValue>();
  const explicitProMonths = fullTimeExperience
    .map((e) => e.months)
    .filter((m): m is number => m !== null && m > 0);
  if (explicitProMonths.length > 0) {
    const sumMonths = explicitProMonths.reduce((a, b) => a + b, 0);
    const years = Math.floor(sumMonths / 12);
    const remMonths = sumMonths % 12;
    const formatted =
      years > 0
        ? `${years} yr${years > 1 ? 's' : ''}${remMonths > 0 ? ` ${remMonths} mo` : ''}`
        : `${sumMonths} month${sumMonths > 1 ? 's' : ''}`;
    totalProfExpField = foundField(
      { months: sumMonths, formatted, excludesInternships: true },
      fullTimeExperience[0]?.excerpt ?? formatted,
      fullTimeExperience[0]?.pageNumber ?? null,
      'Professional Experience',
      'medium',
    );
  } else if (fullTimeExperience.length === 0 && (edu.degree.status === 'found' || allInternships.length > 0)) {
    totalProfExpField = foundField(
      { months: 0, formatted: '0 months (no full-time experience listed)', excludesInternships: true },
      edu.degree.provenance.excerpt ?? allInternships[0]?.excerpt ?? 'Education / Internship only',
      edu.degree.provenance.pageNumber ?? allInternships[0]?.pageNumber ?? null,
      'Inferred from absence of full-time roles',
      'medium',
    );
  }

  let fresherStatusField = unknownField<'fresher' | 'experienced'>();
  const fullText = parsedDoc.lines.map((l) => l.text).join(' ');
  if (fullTimeExperience.length > 0) {
    fresherStatusField = foundField(
      'experienced',
      fullTimeExperience[0]?.excerpt ?? '',
      fullTimeExperience[0]?.pageNumber ?? null,
      'Professional Experience',
      'high',
    );
  } else if (
    /\bfresher\b|\bnew\s+grad\b|\bundergraduate\b|\bpursuing\b/i.test(fullText) ||
    (edu.degree.status === 'found' && fullTimeExperience.length === 0)
  ) {
    fresherStatusField = foundField(
      'fresher',
      edu.degree.provenance.excerpt ?? 'Entry-level / student profile',
      edu.degree.provenance.pageNumber ?? null,
      'Education / Summary',
      'medium',
    );
  }

  const parsedProjects = parseProjects(projectLines);
  const projectsField =
    parsedProjects.titles.length > 0
      ? foundField(
          parsedProjects.titles,
          parsedProjects.descriptions[0]?.excerpt ?? parsedProjects.titles[0]?.title ?? '',
          parsedProjects.descriptions[0]?.pageNumber ?? null,
          'Projects',
          'high',
        )
      : unknownField<ProjectTitleEntry[]>();

  const projectDescriptionsField =
    parsedProjects.descriptions.length > 0
      ? foundField(
          parsedProjects.descriptions,
          parsedProjects.descriptions[0]?.excerpt ?? '',
          parsedProjects.descriptions[0]?.pageNumber ?? null,
          'Projects',
          'high',
        )
      : unknownField<ProjectDescriptionEntry[]>();

  const projectTechnologiesField =
    parsedProjects.technologies.length > 0
      ? foundField(
          parsedProjects.technologies,
          parsedProjects.descriptions[0]?.excerpt ?? '',
          parsedProjects.descriptions[0]?.pageNumber ?? null,
          'Projects',
          'high',
        )
      : unknownField<ProjectTechnologiesEntry[]>();

  const certs = parseBulletList(certLines);
  const certificationsField =
    certs.length > 0
      ? foundField(certs, certs[0] ?? '', certLines[0]?.pageNumber ?? null, 'Certifications', 'high')
      : unknownField<string[]>();

  const achievements = parseBulletList(achievementLines);
  const achievementsField =
    achievements.length > 0
      ? foundField(
          achievements,
          achievements[0] ?? '',
          achievementLines[0]?.pageNumber ?? null,
          'Achievements',
          'high',
        )
      : unknownField<string[]>();

  // Build Skill Evidence Ledger across the 4 strict categories
  const evidenceBySkill = new Map<string, Omit<SkillEvidenceEntry, 'profileId' | 'updatedAt'>>();
  const categoryLists: Record<SkillCategoryKey, Set<string>> = {
    programmingLanguages: new Set(),
    frameworks: new Set(),
    libraries: new Set(),
    databases: new Set(),
    developmentTools: new Set(),
    cloudTechnologies: new Set(),
    technicalSkills: new Set(),
  };

  const categoryPriority: Record<SkillEvidenceEntry['category'], number> = {
    experienceDemonstrated: 4,
    projectDemonstrated: 3,
    claimed: 2,
    unverified: 1,
  };

  const recordEvidence = (
    canonical: string,
    skillCategory: SkillCategoryKey,
    originalWording: string,
    evidenceCategory: SkillEvidenceEntry['category'],
    excerpt: string,
    sourceSection: string,
    pageNumber: number | null,
  ): void => {
    categoryLists[skillCategory].add(canonical);
    const existing = evidenceBySkill.get(canonical);
    if (!existing || categoryPriority[evidenceCategory] > categoryPriority[existing.category]) {
      evidenceBySkill.set(canonical, {
        id: `skill_${canonical.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        normalizedSkill: canonical,
        originalWording,
        category: evidenceCategory,
        supportingExcerpt: excerpt.slice(0, 280),
        sourceSection,
        pageNumber,
        verificationStatus: 'auto_classified',
      });
    }
  };

  // 1. Skills section -> claimed (or unverified when hedged with "familiar with", "exposure to", etc.)
  for (const line of skillsLines) {
    const isAmbiguous = AMBIGUOUS_SKILL_PREFIX_REGEX.test(line.text);
    for (const hit of matchSkillsInText(line.text)) {
      recordEvidence(
        hit.canonical,
        hit.category,
        hit.originalWording,
        isAmbiguous ? 'unverified' : 'claimed',
        line.text,
        isAmbiguous ? 'Skills (Ambiguous)' : 'Skills',
        line.pageNumber,
      );
    }
  }

  // 2. Projects -> projectDemonstrated
  for (const projDesc of parsedProjects.descriptions) {
    const combined = `${projDesc.title}: ${projDesc.description}`;
    for (const hit of matchSkillsInText(combined)) {
      recordEvidence(
        hit.canonical,
        hit.category,
        hit.originalWording,
        'projectDemonstrated',
        projDesc.excerpt,
        `Projects · ${projDesc.title}`,
        projDesc.pageNumber,
      );
    }
  }

  // 3. Internships & Professional experience -> experienceDemonstrated
  for (const intern of allInternships) {
    const combined = `${intern.role} ${intern.organization} ${intern.bullets.join(' ')}`;
    for (const hit of matchSkillsInText(combined)) {
      recordEvidence(
        hit.canonical,
        hit.category,
        hit.originalWording,
        'experienceDemonstrated',
        intern.excerpt,
        `Internship · ${intern.organization}`,
        intern.pageNumber,
      );
    }
  }

  for (const exp of fullTimeExperience) {
    const combined = `${exp.role} ${exp.organization} ${exp.bullets.join(' ')}`;
    for (const hit of matchSkillsInText(combined)) {
      recordEvidence(
        hit.canonical,
        hit.category,
        hit.originalWording,
        'experienceDemonstrated',
        exp.excerpt,
        `Experience · ${exp.organization}`,
        exp.pageNumber,
      );
    }
  }

  // 4. Other/Summary lines mentioning skills without clear project/work context -> unverified
  const otherLines = sections
    .filter((s) => s.section === 'summary' || s.section === 'other' || s.section === 'certifications')
    .flatMap((s) => s.lines);
  for (const line of otherLines) {
    for (const hit of matchSkillsInText(line.text)) {
      if (!evidenceBySkill.has(hit.canonical)) {
        recordEvidence(
          hit.canonical,
          hit.category,
          hit.originalWording,
          'unverified',
          line.text,
          'Summary / Other',
          line.pageNumber,
        );
      }
    }
  }

  const makeSkillCategoryField = (key: SkillCategoryKey): ExtractedField<string[]> => {
    const values = Array.from(categoryLists[key]);
    if (values.length === 0) {
      return unknownField<string[]>();
    }
    const firstSkill = values[0];
    const firstEvidence = firstSkill ? evidenceBySkill.get(firstSkill) : undefined;
    return foundField(
      values,
      firstEvidence?.supportingExcerpt ?? values.join(', '),
      firstEvidence?.pageNumber ?? null,
      firstEvidence?.sourceSection ?? 'Skills',
      'high',
    );
  };

  const fields: CandidateProfileFields = {
    name,
    country,
    graduationYear: edu.graduationYear,
    degree: edu.degree,
    branchOrSpecialization: edu.branchOrSpecialization,
    university: edu.university,
    cgpaOrPercentage: edu.cgpaOrPercentage,
    totalProfessionalExperience: totalProfExpField,
    fresherOrExperiencedStatus: fresherStatusField,
    programmingLanguages: makeSkillCategoryField('programmingLanguages'),
    frameworks: makeSkillCategoryField('frameworks'),
    libraries: makeSkillCategoryField('libraries'),
    databases: makeSkillCategoryField('databases'),
    developmentTools: makeSkillCategoryField('developmentTools'),
    cloudTechnologies: makeSkillCategoryField('cloudTechnologies'),
    technicalSkills: makeSkillCategoryField('technicalSkills'),
    projects: projectsField,
    projectDescriptions: projectDescriptionsField,
    projectTechnologies: projectTechnologiesField,
    internshipExperience: internshipField,
    professionalExperience: professionalField,
    certifications: certificationsField,
    achievements: achievementsField,
  };

  return {
    documentMeta: {
      fileName: 'uploaded-resume',
      fileType: parsedDoc.fileType,
      mimeType:
        parsedDoc.fileType === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSizeBytes: 0,
      pageCount: parsedDoc.pageCount,
      extractedCharCount: parsedDoc.extractedCharCount,
      isLikelyScanned: parsedDoc.isLikelyScanned,
    },
    warnings: parsedDoc.warnings,
    parserEngine: parsedDoc.parserEngine,
    fields,
    skillEvidence: Array.from(evidenceBySkill.values()),
  };
}
