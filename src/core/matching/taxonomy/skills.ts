import type { TaxonomySkillEntry } from '../types/matching';

/**
 * Curated extensible skill taxonomy.
 * Preserves strict boundaries:
 * - Java !== JavaScript
 * - React !== React Native
 * - SQL !== SQLite (SQLite supports SQL parent, never the reverse)
 * - MongoDB does NOT support SQL
 * - HTML/CSS do NOT support JavaScript
 * - Python does NOT automatically imply Django/Flask/FastAPI
 * - Database usage does NOT imply Database Administration
 */
export const TAXONOMY_SKILLS: readonly TaxonomySkillEntry[] = [
  // Programming languages
  { canonical: 'TypeScript', category: 'programmingLanguages', aliases: ['typescript', 'ts'] },
  {
    canonical: 'JavaScript',
    category: 'programmingLanguages',
    aliases: ['javascript', 'js', 'ecmascript', 'es6'],
  },
  { canonical: 'Python', category: 'programmingLanguages', aliases: ['python', 'py', 'python3'] },
  { canonical: 'Java', category: 'programmingLanguages', aliases: ['java', 'java se', 'java ee'] },
  { canonical: 'C++', category: 'programmingLanguages', aliases: ['c++', 'cpp'] },
  { canonical: 'C#', category: 'programmingLanguages', aliases: ['c#', 'csharp', '.net c#'] },
  { canonical: 'C', category: 'programmingLanguages', aliases: ['c', 'c language'] },
  { canonical: 'Go', category: 'programmingLanguages', aliases: ['go', 'golang'] },
  { canonical: 'Rust', category: 'programmingLanguages', aliases: ['rust'] },
  {
    canonical: 'SQL',
    category: 'programmingLanguages',
    aliases: ['sql', 'pl/sql', 't-sql', 'structured query language'],
    supportsParents: ['Database Fundamentals'],
  },
  { canonical: 'HTML', category: 'programmingLanguages', aliases: ['html', 'html5'] },
  { canonical: 'CSS', category: 'programmingLanguages', aliases: ['css', 'css3'] },
  { canonical: 'Bash', category: 'programmingLanguages', aliases: ['bash', 'shell scripting'] },

  // Frameworks (React and React Native remain strictly distinct)
  { canonical: 'React Native', category: 'frameworks', aliases: ['react native', 'react-native'] },
  { canonical: 'React', category: 'frameworks', aliases: ['react', 'reactjs', 'react.js'] },
  { canonical: 'Next.js', category: 'frameworks', aliases: ['next.js', 'nextjs'] },
  { canonical: 'Node.js', category: 'frameworks', aliases: ['node.js', 'nodejs', 'node'] },
  { canonical: 'Express', category: 'frameworks', aliases: ['express', 'express.js', 'expressjs'] },
  { canonical: 'FastAPI', category: 'frameworks', aliases: ['fastapi'] },
  { canonical: 'Django', category: 'frameworks', aliases: ['django'] },
  { canonical: 'Flask', category: 'frameworks', aliases: ['flask'] },
  { canonical: 'Spring Boot', category: 'frameworks', aliases: ['spring boot', 'springboot'] },
  { canonical: 'Angular', category: 'frameworks', aliases: ['angular', 'angularjs'] },
  { canonical: 'Vue.js', category: 'frameworks', aliases: ['vue', 'vue.js', 'vuejs'] },
  {
    canonical: 'Tailwind CSS',
    category: 'frameworks',
    aliases: ['tailwind', 'tailwind css', 'tailwindcss'],
  },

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
  {
    canonical: 'PostgreSQL',
    category: 'databases',
    aliases: ['postgresql', 'postgres', 'psql'],
    supportsParents: ['SQL', 'Database Fundamentals'],
  },
  {
    canonical: 'MySQL',
    category: 'databases',
    aliases: ['mysql'],
    supportsParents: ['SQL', 'Database Fundamentals'],
  },
  {
    canonical: 'SQLite',
    category: 'databases',
    aliases: ['sqlite', 'sqlite3'],
    supportsParents: ['SQL', 'Database Fundamentals'],
  },
  {
    canonical: 'MongoDB',
    category: 'databases',
    aliases: ['mongodb', 'mongo'],
    supportsParents: ['NoSQL', 'Database Fundamentals'],
  },
  {
    canonical: 'Redis',
    category: 'databases',
    aliases: ['redis'],
    supportsParents: ['Caching', 'Database Fundamentals'],
  },
  { canonical: 'IndexedDB', category: 'databases', aliases: ['indexeddb'] },
  {
    canonical: 'DynamoDB',
    category: 'databases',
    aliases: ['dynamodb'],
    supportsParents: ['NoSQL'],
  },
  // Explicitly separate from SQL/PostgreSQL/MySQL: using a database never implies DBA expertise
  {
    canonical: 'Database Administration',
    category: 'databases',
    aliases: ['database administration', 'dba', 'db administration'],
  },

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
  {
    canonical: 'VS Code',
    category: 'developmentTools',
    aliases: ['vs code', 'vscode', 'visual studio code'],
  },
  { canonical: 'Postman', category: 'developmentTools', aliases: ['postman'] },
  { canonical: 'Linux', category: 'developmentTools', aliases: ['linux'] },

  // Cloud Technologies
  { canonical: 'AWS', category: 'cloudTechnologies', aliases: ['aws', 'amazon web services'] },
  { canonical: 'Azure', category: 'cloudTechnologies', aliases: ['azure', 'microsoft azure'] },
  {
    canonical: 'Google Cloud',
    category: 'cloudTechnologies',
    aliases: ['gcp', 'google cloud', 'google cloud platform'],
  },
  { canonical: 'Firebase', category: 'cloudTechnologies', aliases: ['firebase'] },
  { canonical: 'Vercel', category: 'cloudTechnologies', aliases: ['vercel'] },

  // Technical Concepts & Fundamentals
  {
    canonical: 'REST APIs',
    category: 'technicalSkills',
    aliases: ['rest api', 'rest apis', 'restful api', 'restful apis', 'rest'],
  },
  { canonical: 'GraphQL', category: 'technicalSkills', aliases: ['graphql'] },
  {
    canonical: 'Data Structures & Algorithms',
    category: 'technicalSkills',
    aliases: ['data structures', 'data structures & algorithms', 'dsa', 'algorithms'],
  },
  {
    canonical: 'Object-Oriented Programming',
    category: 'technicalSkills',
    aliases: ['oop', 'object-oriented programming', 'object oriented programming'],
  },
  {
    canonical: 'Database Indexing',
    category: 'technicalSkills',
    aliases: [
      'database indexing',
      'sql indexing',
      'composite index',
      'composite indexes',
      'b-tree index',
      'indexing',
    ],
    supportsParents: ['Database Optimization', 'Database Fundamentals'],
  },
  {
    canonical: 'Database Optimization',
    category: 'technicalSkills',
    aliases: [
      'database optimization',
      'query optimization',
      'sql query optimization',
      'index optimization',
      'optimize database queries',
      'query performance',
    ],
    supportsParents: ['Database Fundamentals'],
  },
  {
    canonical: 'Database Fundamentals',
    category: 'technicalSkills',
    aliases: ['database fundamentals', 'relational databases', 'rdbms', 'dbms', 'databases'],
  },
  {
    canonical: 'Database Administration',
    category: 'technicalSkills',
    aliases: ['database administration', 'dba', 'database administrator'],
  },
  { canonical: 'NoSQL', category: 'technicalSkills', aliases: ['nosql', 'no-sql'] },
  { canonical: 'Caching', category: 'technicalSkills', aliases: ['caching', 'in-memory cache'] },
  {
    canonical: 'Unit Testing',
    category: 'technicalSkills',
    aliases: ['unit testing', 'integration testing', 'test-driven development', 'tdd'],
  },
  { canonical: 'CI/CD', category: 'technicalSkills', aliases: ['ci/cd', 'cicd', 'github actions'] },
  { canonical: 'Microservices', category: 'technicalSkills', aliases: ['microservices'] },
];

export const TAXONOMY_BY_CANONICAL = new Map<string, TaxonomySkillEntry>(
  TAXONOMY_SKILLS.map((entry) => [entry.canonical, entry]),
);
