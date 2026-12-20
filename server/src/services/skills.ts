/**
 * Skills dictionary used for both CVs and job descriptions, so both sides are
 * compared using the same canonical skill names.
 */
export interface SkillDef {
  name: string;
  category: 'language' | 'frontend' | 'backend' | 'database' | 'cloud' | 'data' | 'tool' | 'design' | 'mobile' | 'testing' | 'concept';
  aliases?: string[]; // case-insensitive literal aliases
  pattern?: RegExp; // custom pattern for ambiguous short names
}

export const SKILLS: SkillDef[] = [
  // Languages
  { name: 'JavaScript', category: 'language', aliases: ['javascript', 'js', 'es6', 'ecmascript'] },
  { name: 'TypeScript', category: 'language', aliases: ['typescript'] },
  { name: 'Python', category: 'language', aliases: ['python', 'python3'] },
  { name: 'Java', category: 'language', aliases: ['java', 'java se', 'core java'] },
  { name: 'C++', category: 'language', aliases: ['c++', 'cpp'] },
  { name: 'C#', category: 'language', aliases: ['c#', 'csharp'] },
  { name: 'C', category: 'language', pattern: /(?:^|[\s,|/(•·:])C(?=\s*[,|/)•·]|\.(?:\s|$)|\s*$|\s+(?:programming|language))/m },
  { name: 'Go', category: 'language', aliases: ['golang'], pattern: /(?:^|[\s,|/(•·:])Go(?=\s*[,|/)•·]|\.(?:\s|$)|\s*$|\s+(?:lang|programming|language|developer|engineer))/m },
  { name: 'Rust', category: 'language', aliases: ['rust'] },
  { name: 'Kotlin', category: 'language', aliases: ['kotlin'] },
  { name: 'Swift', category: 'language', aliases: ['swift'] },
  { name: 'PHP', category: 'language', aliases: ['php'] },
  { name: 'Ruby', category: 'language', aliases: ['ruby'] },
  { name: 'R', category: 'language', pattern: /(?:^|[\s,|/(•·:])R(?=\s*[,|/)•·]|\s+(?:programming|language|studio))/m },
  { name: 'Scala', category: 'language', aliases: ['scala'] },
  { name: 'Dart', category: 'language', aliases: ['dart'] },
  { name: 'SQL', category: 'database', aliases: ['sql', 'mysql', 'postgresql', 'postgres', 'sqlite', 'pl/sql', 't-sql', 'sql server'] },
  { name: 'HTML', category: 'frontend', aliases: ['html', 'html5'] },
  { name: 'CSS', category: 'frontend', aliases: ['css', 'css3', 'scss', 'sass'] },
  { name: 'Bash', category: 'tool', aliases: ['bash', 'shell scripting', 'powershell'] },

  // Frontend
  { name: 'React', category: 'frontend', aliases: ['react', 'react.js', 'reactjs', 'react js'] },
  { name: 'Next.js', category: 'frontend', aliases: ['next.js', 'nextjs', 'next js'] },
  { name: 'Angular', category: 'frontend', aliases: ['angular', 'angularjs', 'angular.js'] },
  { name: 'Vue', category: 'frontend', aliases: ['vue', 'vue.js', 'vuejs', 'nuxt', 'nuxt.js'] },
  { name: 'Svelte', category: 'frontend', aliases: ['svelte', 'sveltekit'] },
  { name: 'Redux', category: 'frontend', aliases: ['redux', 'redux toolkit', 'zustand'] },
  { name: 'Tailwind CSS', category: 'frontend', aliases: ['tailwind', 'tailwindcss', 'tailwind css'] },
  { name: 'Bootstrap', category: 'frontend', aliases: ['bootstrap'] },
  { name: 'jQuery', category: 'frontend', aliases: ['jquery'] },
  { name: 'Vite', category: 'tool', aliases: ['vite', 'webpack'] },

  // Backend
  { name: 'Node.js', category: 'backend', aliases: ['node.js', 'nodejs', 'node js', 'node'] },
  { name: 'Express', category: 'backend', aliases: ['express', 'express.js', 'expressjs'] },
  { name: 'NestJS', category: 'backend', aliases: ['nestjs', 'nest.js'] },
  { name: 'Django', category: 'backend', aliases: ['django'] },
  { name: 'Flask', category: 'backend', aliases: ['flask'] },
  { name: 'FastAPI', category: 'backend', aliases: ['fastapi'] },
  { name: 'Spring Boot', category: 'backend', aliases: ['spring boot', 'springboot', 'spring framework', 'spring mvc'] },
  { name: '.NET', category: 'backend', aliases: ['.net', 'asp.net', 'dotnet', '.net core'] },
  { name: 'Laravel', category: 'backend', aliases: ['laravel'] },
  { name: 'Ruby on Rails', category: 'backend', aliases: ['rails', 'ruby on rails'] },
  { name: 'REST APIs', category: 'backend', aliases: ['rest api', 'restful', 'rest apis', 'restful apis', 'rest-api'] },
  { name: 'GraphQL', category: 'backend', aliases: ['graphql', 'apollo'] },
  { name: 'Microservices', category: 'concept', aliases: ['microservices', 'microservice'] },
  { name: 'WebSockets', category: 'backend', aliases: ['websocket', 'websockets', 'socket.io'] },

  // Databases
  { name: 'MongoDB', category: 'database', aliases: ['mongodb', 'mongo', 'mongoose'] },
  { name: 'PostgreSQL', category: 'database', aliases: ['postgresql', 'postgres'] },
  { name: 'MySQL', category: 'database', aliases: ['mysql'] },
  { name: 'Redis', category: 'database', aliases: ['redis'] },
  { name: 'Firebase', category: 'database', aliases: ['firebase', 'firestore'] },
  { name: 'Supabase', category: 'database', aliases: ['supabase'] },
  { name: 'Elasticsearch', category: 'database', aliases: ['elasticsearch', 'opensearch'] },

  // Cloud & DevOps
  { name: 'AWS', category: 'cloud', aliases: ['aws', 'amazon web services', 'ec2', 's3', 'lambda'] },
  { name: 'Azure', category: 'cloud', aliases: ['azure', 'microsoft azure'] },
  { name: 'GCP', category: 'cloud', aliases: ['gcp', 'google cloud', 'google cloud platform'] },
  { name: 'Docker', category: 'cloud', aliases: ['docker', 'containerization'] },
  { name: 'Kubernetes', category: 'cloud', aliases: ['kubernetes', 'k8s'] },
  { name: 'CI/CD', category: 'cloud', aliases: ['ci/cd', 'cicd', 'github actions', 'jenkins', 'gitlab ci', 'continuous integration'] },
  { name: 'Terraform', category: 'cloud', aliases: ['terraform'] },
  { name: 'Linux', category: 'tool', aliases: ['linux', 'unix', 'ubuntu'] },
  { name: 'Nginx', category: 'cloud', aliases: ['nginx'] },
  { name: 'Vercel', category: 'cloud', aliases: ['vercel', 'netlify'] },

  // Tools
  { name: 'Git', category: 'tool', aliases: ['git', 'version control'] },
  { name: 'GitHub', category: 'tool', aliases: ['github', 'gitlab', 'bitbucket'] },
  { name: 'Postman', category: 'tool', aliases: ['postman'] },
  { name: 'Jira', category: 'tool', aliases: ['jira'] },
  { name: 'Excel', category: 'data', aliases: ['excel', 'ms excel', 'microsoft excel', 'spreadsheets', 'google sheets'] },

  // Data & AI
  { name: 'AI/ML', category: 'data', aliases: ['ai/ml', 'machine learning', 'artificial intelligence'], pattern: /(?<![A-Za-z])(?:AI|ML)(?![A-Za-z])/ },
  { name: 'Deep Learning', category: 'data', aliases: ['deep learning', 'neural networks', 'cnn', 'rnn'] },
  { name: 'NLP', category: 'data', aliases: ['nlp', 'natural language processing'] },
  { name: 'LLMs', category: 'data', aliases: ['llm', 'llms', 'large language models', 'generative ai', 'genai', 'gen ai', 'prompt engineering', 'rag', 'langchain'] },
  { name: 'Computer Vision', category: 'data', aliases: ['computer vision', 'opencv'] },
  { name: 'TensorFlow', category: 'data', aliases: ['tensorflow', 'keras'] },
  { name: 'PyTorch', category: 'data', aliases: ['pytorch', 'torch'] },
  { name: 'scikit-learn', category: 'data', aliases: ['scikit-learn', 'sklearn', 'scikit learn'] },
  { name: 'Pandas', category: 'data', aliases: ['pandas'] },
  { name: 'NumPy', category: 'data', aliases: ['numpy'] },
  { name: 'Data Analysis', category: 'data', aliases: ['data analysis', 'data analytics', 'data analyst', 'eda', 'exploratory data analysis'] },
  { name: 'Data Visualization', category: 'data', aliases: ['data visualization', 'matplotlib', 'seaborn', 'plotly', 'd3.js'] },
  { name: 'Power BI', category: 'data', aliases: ['power bi', 'powerbi'] },
  { name: 'Tableau', category: 'data', aliases: ['tableau'] },
  { name: 'Statistics', category: 'data', aliases: ['statistics', 'statistical analysis', 'probability'] },
  { name: 'Spark', category: 'data', aliases: ['spark', 'pyspark', 'apache spark', 'hadoop'] },

  // Mobile
  { name: 'React Native', category: 'mobile', aliases: ['react native', 'react-native'] },
  { name: 'Flutter', category: 'mobile', aliases: ['flutter'] },
  { name: 'Android', category: 'mobile', aliases: ['android', 'android studio'] },
  { name: 'iOS', category: 'mobile', aliases: ['ios', 'swiftui'] },

  // Testing
  { name: 'Jest', category: 'testing', aliases: ['jest', 'vitest', 'mocha', 'chai'] },
  { name: 'Testing', category: 'testing', aliases: ['unit testing', 'test automation', 'tdd', 'integration testing'] },
  { name: 'Cypress', category: 'testing', aliases: ['cypress', 'playwright', 'selenium'] },

  // Design
  { name: 'Figma', category: 'design', aliases: ['figma'] },
  { name: 'UI/UX', category: 'design', aliases: ['ui/ux', 'ux', 'ui design', 'user experience', 'user interface', 'wireframing', 'prototyping'] },
  { name: 'Adobe XD', category: 'design', aliases: ['adobe xd'] },

  // Concepts
  { name: 'Data Structures & Algorithms', category: 'concept', aliases: ['data structures', 'algorithms', 'dsa', 'data structures and algorithms'] },
  { name: 'OOP', category: 'concept', aliases: ['oop', 'object oriented programming', 'object-oriented programming', 'oops'] },
  { name: 'System Design', category: 'concept', aliases: ['system design'] },
  { name: 'Agile', category: 'concept', aliases: ['agile', 'scrum'] },
  { name: 'Authentication', category: 'concept', aliases: ['jwt', 'oauth', 'authentication'] },
  { name: 'Cybersecurity', category: 'concept', aliases: ['cybersecurity', 'cyber security', 'information security', 'penetration testing'] },
  { name: 'Blockchain', category: 'concept', aliases: ['blockchain', 'web3', 'solidity', 'ethereum'] },
];

export const SOFT_SKILLS = [
  'communication',
  'teamwork',
  'leadership',
  'problem solving',
  'problem-solving',
  'time management',
  'critical thinking',
  'collaboration',
  'adaptability',
  'creativity',
  'attention to detail',
  'presentation',
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Pre-compile one regex per skill. Boundaries treat + # . as word characters so
// "C++" and "Node.js" match precisely and "Java" does not match "JavaScript".
const COMPILED = SKILLS.map((s) => {
  const patterns: RegExp[] = [];
  if (s.aliases?.length) {
    const alt = s.aliases
      .slice()
      .sort((a, b) => b.length - a.length)
      .map(escape)
      .join('|');
    patterns.push(new RegExp(`(?<![A-Za-z0-9+#])(?:${alt})(?![A-Za-z0-9+#]|\\.[A-Za-z])`, 'i'));
  }
  if (s.pattern) patterns.push(s.pattern);
  return { def: s, patterns };
});

export function extractSkills(text: string): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const { def, patterns } of COMPILED) {
    if (patterns.some((p) => p.test(text))) found.push(def.name);
  }
  return found;
}

export function extractSoftSkills(text: string): string[] {
  const lower = text.toLowerCase();
  const out = new Set<string>();
  for (const s of SOFT_SKILLS) if (lower.includes(s)) out.add(s.replace('-', ' ').replace(/^\w/, (c) => c.toUpperCase()));
  return [...out];
}

/** Map a free-text skill (e.g. from user edits) to its canonical name when known. */
export function canonicalSkill(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  const lower = t.toLowerCase();
  // An exact skill name wins over another skill's alias: "PostgreSQL" is its own skill,
  // even though the broader "SQL" entry also lists it as an alias.
  const exact = SKILLS.find((s) => s.name.toLowerCase() === lower);
  if (exact) return exact.name;
  // An alias listed by several skills ("postgres") belongs to the more specific one, whose name contains it.
  const byAlias = SKILLS.filter((s) => s.aliases?.includes(lower));
  const specific = byAlias.find((s) => s.name.toLowerCase().includes(lower));
  return (specific ?? byAlias[0])?.name ?? t;
}

export function skillCategory(name: string): SkillDef['category'] | undefined {
  return SKILLS.find((s) => s.name === name)?.category;
}

export const SKILL_NAMES = SKILLS.map((s) => s.name);
