export type SkillCategoryKey =
  | 'programmingLanguages'
  | 'frameworks'
  | 'libraries'
  | 'databases'
  | 'developmentTools'
  | 'cloudTechnologies'
  | 'technicalSkills';

export interface SkillDefinition {
  canonical: string;
  category: SkillCategoryKey;
  aliases: readonly string[];
}

export const SKILL_CATALOG: readonly SkillDefinition[] = [
  // Programming languages
  { canonical: 'TypeScript', category: 'programmingLanguages', aliases: ['typescript', 'ts'] },
  { canonical: 'JavaScript', category: 'programmingLanguages', aliases: ['javascript', 'js', 'ecmascript'] },
  { canonical: 'Python', category: 'programmingLanguages', aliases: ['python', 'py'] },
  { canonical: 'Java', category: 'programmingLanguages', aliases: ['java'] },
  { canonical: 'C++', category: 'programmingLanguages', aliases: ['c++', 'cpp'] },
  { canonical: 'C#', category: 'programmingLanguages', aliases: ['c#', 'csharp'] },
  { canonical: 'C', category: 'programmingLanguages', aliases: ['c language', 'c'] },
  { canonical: 'Go', category: 'programmingLanguages', aliases: ['golang', 'go'] },
  { canonical: 'Rust', category: 'programmingLanguages', aliases: ['rust'] },
  { canonical: 'SQL', category: 'programmingLanguages', aliases: ['sql', 'pl/sql', 't-sql'] },
  { canonical: 'HTML', category: 'programmingLanguages', aliases: ['html', 'html5'] },
  { canonical: 'CSS', category: 'programmingLanguages', aliases: ['css', 'css3'] },
  { canonical: 'Bash', category: 'programmingLanguages', aliases: ['bash', 'shell scripting'] },

  // Frameworks
  { canonical: 'React', category: 'frameworks', aliases: ['react', 'reactjs', 'react.js'] },
  { canonical: 'Next.js', category: 'frameworks', aliases: ['next.js', 'nextjs'] },
  { canonical: 'Node.js', category: 'frameworks', aliases: ['node.js', 'nodejs'] },
  { canonical: 'Express', category: 'frameworks', aliases: ['express', 'express.js', 'expressjs'] },
  { canonical: 'FastAPI', category: 'frameworks', aliases: ['fastapi'] },
  { canonical: 'Django', category: 'frameworks', aliases: ['django'] },
  { canonical: 'Flask', category: 'frameworks', aliases: ['flask'] },
  { canonical: 'Spring Boot', category: 'frameworks', aliases: ['spring boot', 'springboot'] },
  { canonical: 'Angular', category: 'frameworks', aliases: ['angular', 'angularjs'] },
  { canonical: 'Vue.js', category: 'frameworks', aliases: ['vue', 'vue.js', 'vuejs'] },
  { canonical: 'Tailwind CSS', category: 'frameworks', aliases: ['tailwind', 'tailwind css', 'tailwindcss'] },

  // Libraries
  { canonical: 'Redux', category: 'libraries', aliases: ['redux', 'redux toolkit'] },
  { canonical: 'Pandas', category: 'libraries', aliases: ['pandas'] },
  { canonical: 'NumPy', category: 'libraries', aliases: ['numpy'] },
  { canonical: 'Scikit-learn', category: 'libraries', aliases: ['scikit-learn', 'sklearn'] },
  { canonical: 'PyTorch', category: 'libraries', aliases: ['pytorch'] },
  { canonical: 'TensorFlow', category: 'libraries', aliases: ['tensorflow'] },
  { canonical: 'Dexie.js', category: 'libraries', aliases: ['dexie', 'dexie.js'] },
  { canonical: 'PDF.js', category: 'libraries', aliases: ['pdf.js', 'pdfjs', 'pdfjs-dist'] },
  { canonical: 'Axios', category: 'libraries', aliases: ['axios'] },
  { canonical: 'Prisma', category: 'libraries', aliases: ['prisma'] },

  // Databases
  { canonical: 'PostgreSQL', category: 'databases', aliases: ['postgresql', 'postgres'] },
  { canonical: 'MySQL', category: 'databases', aliases: ['mysql'] },
  { canonical: 'SQLite', category: 'databases', aliases: ['sqlite', 'sqlite3'] },
  { canonical: 'MongoDB', category: 'databases', aliases: ['mongodb', 'mongo'] },
  { canonical: 'Redis', category: 'databases', aliases: ['redis'] },
  { canonical: 'IndexedDB', category: 'databases', aliases: ['indexeddb'] },
  { canonical: 'DynamoDB', category: 'databases', aliases: ['dynamodb'] },

  // Development Tools
  { canonical: 'Git', category: 'developmentTools', aliases: ['git'] },
  { canonical: 'GitHub', category: 'developmentTools', aliases: ['github'] },
  { canonical: 'Docker', category: 'developmentTools', aliases: ['docker'] },
  { canonical: 'Kubernetes', category: 'developmentTools', aliases: ['kubernetes', 'k8s'] },
  { canonical: 'Vite', category: 'developmentTools', aliases: ['vite'] },
  { canonical: 'Webpack', category: 'developmentTools', aliases: ['webpack'] },
  { canonical: 'Vitest', category: 'developmentTools', aliases: ['vitest'] },
  { canonical: 'Jest', category: 'developmentTools', aliases: ['jest'] },
  { canonical: 'Playwright', category: 'developmentTools', aliases: ['playwright'] },
  { canonical: 'VS Code', category: 'developmentTools', aliases: ['vs code', 'vscode', 'visual studio code'] },
  { canonical: 'Postman', category: 'developmentTools', aliases: ['postman'] },
  { canonical: 'Linux', category: 'developmentTools', aliases: ['linux'] },

  // Cloud Technologies
  { canonical: 'AWS', category: 'cloudTechnologies', aliases: ['aws', 'amazon web services'] },
  { canonical: 'Azure', category: 'cloudTechnologies', aliases: ['azure', 'microsoft azure'] },
  { canonical: 'Google Cloud', category: 'cloudTechnologies', aliases: ['gcp', 'google cloud', 'google cloud platform'] },
  { canonical: 'Firebase', category: 'cloudTechnologies', aliases: ['firebase'] },
  { canonical: 'Vercel', category: 'cloudTechnologies', aliases: ['vercel'] },

  // Technical Skills / Concepts
  { canonical: 'REST APIs', category: 'technicalSkills', aliases: ['rest api', 'rest apis', 'restful api', 'restful apis'] },
  { canonical: 'GraphQL', category: 'technicalSkills', aliases: ['graphql'] },
  { canonical: 'Data Structures & Algorithms', category: 'technicalSkills', aliases: ['data structures', 'dsa', 'algorithms'] },
  { canonical: 'Object-Oriented Programming', category: 'technicalSkills', aliases: ['oop', 'object-oriented programming', 'object oriented programming'] },
  { canonical: 'Database Optimization', category: 'technicalSkills', aliases: ['database optimization', 'query optimization', 'composite index', 'composite indexes', 'index optimization', 'optimize database queries'] },
  { canonical: 'Unit Testing', category: 'technicalSkills', aliases: ['unit testing', 'integration testing', 'test-driven development', 'tdd'] },
  { canonical: 'CI/CD', category: 'technicalSkills', aliases: ['ci/cd', 'cicd', 'github actions'] },
  { canonical: 'Microservices', category: 'technicalSkills', aliases: ['microservices'] },
];

export interface MatchedSkillHit {
  canonical: string;
  category: SkillCategoryKey;
  originalWording: string;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches known skills with strict token boundaries so short names like "C", "Go",
 * or "Java" never produce false-positive substring hits.
 */
export function matchSkillsInText(text: string): MatchedSkillHit[] {
  if (!text.trim()) {
    return [];
  }

  const hits = new Map<string, MatchedSkillHit>();

  for (const def of SKILL_CATALOG) {
    for (const alias of def.aliases) {
      // Avoid matching bare single-letter "c" or ambiguous English "go" unless explicitly formatted
      if (alias === 'c') {
        const cMatch = text.match(/(?:^|[,/(\s])C(?=$|[,/)\s.;:])/);
        if (cMatch) {
          hits.set(def.canonical, {
            canonical: def.canonical,
            category: def.category,
            originalWording: 'C',
          });
          break;
        }
        continue;
      }

      if (alias === 'go') {
        const goMatch = text.match(/(?:^|[,/(\s])Go(?=$|[,/)\s.;:])/);
        if (goMatch) {
          hits.set(def.canonical, {
            canonical: def.canonical,
            category: def.category,
            originalWording: 'Go',
          });
          break;
        }
        continue;
      }

      const pattern = new RegExp(`(?<![A-Za-z0-9_+#.])${escapeRegex(alias)}(?![A-Za-z0-9_+#])`, 'i');
      const match = text.match(pattern);
      if (match) {
        hits.set(def.canonical, {
          canonical: def.canonical,
          category: def.category,
          originalWording: match[0],
        });
        break;
      }
    }
  }

  return Array.from(hits.values());
}

export const AMBIGUOUS_SKILL_PREFIX_REGEX =
  /\b(familiar\s+with|exposure\s+to|basic\s+knowledge\s+of|basics\s+of|currently\s+learning|learning|beginner\s+in|introductory)\b/i;
