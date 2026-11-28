/** Fixture payloads shaped like each provider's real responses (fields checked against live APIs on 2026-11-28). */
const now = Math.floor(Date.now() / 1000);
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400e3).toISOString();

export const remotiveFixture = {
  'job-count': 2,
  jobs: [
    {
      id: 101,
      url: 'https://remotive.com/remote-jobs/software-dev/full-stack-developer-intern-101',
      title: 'Full Stack Developer Intern',
      company_name: 'Acme Remote',
      company_logo: 'https://remotive.com/job/101/logo',
      category: 'Software Development',
      tags: ['react', 'node.js', 'mongodb'],
      job_type: 'internship',
      publication_date: iso(2).slice(0, 19),
      candidate_required_location: 'Worldwide',
      salary: '$1,000 - $1,500 per month',
      description: '<p>Join us to build <strong>React</strong> and Node.js features. MongoDB and Express experience is a plus. Duration: 6 months internship.</p>',
    },
    {
      id: 102,
      url: 'https://remotive.com/remote-jobs/customer-service/support-102',
      title: 'Customer Support Specialist',
      company_name: 'Helpdesk Co',
      tags: ['support'],
      job_type: 'full_time',
      publication_date: iso(1).slice(0, 19),
      candidate_required_location: 'USA',
      salary: '',
      description: '<p>Answer tickets.</p>',
    },
  ],
};

export const remoteokFixture = [
  { last_updated: now, legal: 'API Terms of Service: Please link back...' },
  {
    slug: 'remote-junior-react-developer-acme-2001',
    id: '2001',
    epoch: now - 3600,
    date: iso(0),
    company: 'Globex',
    company_logo: '',
    position: 'Junior React Developer',
    tags: ['react', 'javascript', 'typescript'],
    description: '<p>React, TypeScript, REST APIs.</p>',
    location: 'Europe',
    salary_min: 30000,
    salary_max: 40000,
    url: 'https://remoteOK.com/remote-jobs/remote-junior-react-developer-acme-2001',
    apply_url: 'https://remoteOK.com/remote-jobs/remote-junior-react-developer-acme-2001',
  },
  {
    slug: 'senior-accountant-3001',
    id: '3001',
    epoch: now - 3600,
    company: 'Ledger Inc',
    position: 'Senior Accountant',
    tags: ['finance'],
    description: 'Accounts',
    location: 'US Only',
    url: 'https://remoteOK.com/remote-jobs/senior-accountant-3001',
  },
];

export const himalayasFixture = {
  totalCount: 1,
  jobs: [
    {
      title: 'Software Engineering Intern',
      excerpt: 'Build product features',
      companyName: 'Mendelia',
      companySlug: 'mendelia',
      companyLogo: 'https://cdn-images.himalayas.app/logo',
      employmentType: 'Intern',
      minSalary: null,
      maxSalary: null,
      salaryPeriod: 'annual',
      seniority: ['Entry-level'],
      currency: 'USD',
      locationRestrictions: ['India', 'Singapore'],
      categories: ['Software-Engineering-Intern'],
      description: '<p>Work with TypeScript, React and Node.js.</p>',
      pubDate: now - 86400,
      expiryDate: now + 30 * 86400,
      applicationLink: 'https://himalayas.app/companies/mendelia/jobs/software-engineering-intern?utm_source=api',
      guid: 'https://himalayas.app/companies/mendelia/jobs/software-engineering-intern',
    },
  ],
};

export const wwrFixture = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss">
<channel><title>WWR</title>
<item>
  <title>Initech: Backend Developer (Node.js)</title>
  <region>Anywhere in the World</region>
  <category>Back-End Programming</category>
  <type>Full-Time</type>
  <description>&lt;p&gt;Node.js, Express, PostgreSQL&lt;/p&gt;</description>
  <pubDate>${new Date(Date.now() - 86400e3).toUTCString()}</pubDate>
  <guid>https://weworkremotely.com/remote-jobs/initech-backend-developer</guid>
  <link>https://weworkremotely.com/remote-jobs/initech-backend-developer</link>
</item>
<item>
  <title>Umbrella: Sales Manager</title>
  <region>USA Only</region>
  <category>Sales and Marketing</category>
  <description>Sell</description>
  <pubDate>${new Date().toUTCString()}</pubDate>
  <link>https://weworkremotely.com/remote-jobs/umbrella-sales-manager</link>
</item>
</channel></rss>`;

export const arbeitnowFixture = {
  data: [
    {
      slug: 'werkstudent-full-stack-berlin-1',
      company_name: 'Berlin Startup GmbH',
      title: 'Working Student Full Stack Developer (m/w/d)',
      description: '<p>React, Node.js, Docker. 6 months internship possible.</p>',
      remote: false,
      url: 'https://www.arbeitnow.com/jobs/companies/berlin-startup/werkstudent-full-stack-berlin-1',
      tags: ['Software Development'],
      job_types: ['Werkstudent', 'working student'],
      location: 'Berlin',
      created_at: now - 7200,
    },
  ],
};

export const jobicyFixture = {
  jobs: [
    {
      id: 5001,
      url: 'https://jobicy.com/jobs/5001-frontend-developer',
      jobTitle: 'Frontend Developer',
      companyName: 'Hooli',
      jobIndustry: ['Programming'],
      jobType: ['Full-Time'],
      jobGeo: 'Anywhere',
      jobLevel: 'Junior',
      jobExcerpt: 'React and CSS',
      jobDescription: '<p>React, HTML, CSS, JavaScript</p>',
      pubDate: iso(3),
      annualSalaryMin: 20000,
      annualSalaryMax: 30000,
      salaryCurrency: 'EUR',
    },
  ],
};

export const simplifyFixture = [
  {
    source: 'Simplify',
    category: 'Software',
    company_name: 'Stripe',
    id: 'sim-1',
    title: 'Software Engineer Intern',
    active: true,
    terms: ['Summer 2027'],
    date_posted: now - 2 * 86400,
    url: 'https://stripe.com/jobs/listing/software-engineer-intern/123',
    locations: ['Remote in USA', 'San Francisco, CA'],
    company_url: 'https://simplify.jobs/c/Stripe',
    is_visible: true,
    sponsorship: 'Offers Sponsorship',
  },
  { id: 'sim-2', company_name: 'Old Co', title: 'Software Engineer Intern', active: false, url: 'https://old.example/job', locations: ['NYC'] },
];

export const serpFixture = {
  jobs_results: [
    {
      job_id: 'g1',
      title: 'MERN Stack Developer Intern',
      company_name: 'Bright Labs',
      location: 'Bengaluru, Karnataka, India',
      via: 'LinkedIn',
      description: 'Work with React, Node.js, Express and MongoDB. Stipend ₹15,000 per month. Duration 6 months internship.',
      detected_extensions: { posted_at: '2 days ago', schedule_type: 'Internship', salary: '₹15K a month' },
      apply_options: [
        { title: 'LinkedIn', link: 'https://www.linkedin.com/jobs/view/123' },
        { title: 'Bright Labs', link: 'https://brightlabs.example/careers/mern-intern' },
      ],
      share_link: 'https://www.google.com/search?ibp=htl;jobs#g1',
    },
  ],
};

export const adzunaFixture = {
  results: [
    {
      id: '777',
      title: 'Graduate Web Developer',
      description: 'JavaScript and React',
      company: { display_name: 'Tyrell' },
      location: { display_name: 'London, UK' },
      salary_min: 28000,
      salary_max: 32000,
      salary_is_predicted: '0',
      contract_time: 'full_time',
      created: iso(4),
      redirect_url: 'https://www.adzuna.co.uk/jobs/details/777',
    },
  ],
};

export const joobleFixture = {
  jobs: [
    {
      id: 9,
      title: 'Python Developer Intern',
      location: 'Pune, India',
      snippet: 'Python, Django, SQL',
      salary: '₹10,000 per month',
      source: 'naukri.com',
      type: 'Internship',
      link: 'https://jooble.org/desc/9',
      company: 'Wayne Tech',
      updated: iso(1),
    },
  ],
};
