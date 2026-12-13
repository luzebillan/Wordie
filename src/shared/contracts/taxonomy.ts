import type { TaxonomyTag } from './cards';

export type DefaultTaxonomyDomain = Readonly<{
  domain: string;
  fields: readonly string[];
}>;

export type DefaultTaxonomyEntry = Readonly<TaxonomyTag & { sortOrder: number }>;

export const DEFAULT_TAXONOMY: readonly DefaultTaxonomyDomain[] = [
  {
    domain: 'Life Science',
    fields: ['Biology', 'Medicine', 'Genetics', 'Neuroscience', 'Biotechnology', 'Pharmacology'],
  },
  {
    domain: 'Basic Science',
    fields: ['Physics', 'Chemistry', 'Mathematics', 'Astronomy', 'Logic'],
  },
  {
    domain: 'Earth Science',
    fields: ['Geology', 'Meteorology', 'Oceanography', 'Environmental Science', 'Ecology'],
  },
  {
    domain: 'Engineering',
    fields: [
      'Computer Science',
      'Software Engineering',
      'Electrical Engineering',
      'Mechanical Engineering',
      'Civil Engineering',
      'AI & Robotics',
    ],
  },
  {
    domain: 'Finance & Economics',
    fields: [
      'Macroeconomics',
      'Microeconomics',
      'Corporate Finance',
      'Investment & Banking',
      'Accounting',
      'Trade & Commerce',
    ],
  },
  {
    domain: 'Politics',
    fields: [
      'International Relations',
      'Political Theory',
      'Comparative Politics',
      'Public Administration',
      'Diplomacy',
    ],
  },
  {
    domain: 'Psychology',
    fields: [
      'Cognitive Psychology',
      'Clinical Psychology',
      'Developmental Psychology',
      'Social Psychology',
      'Behavioral Economics',
    ],
  },
  {
    domain: 'Law',
    fields: [
      'Constitutional Law',
      'Criminal Law',
      'Civil & Commercial Law',
      'International Law',
      'Intellectual Property (IP)',
    ],
  },
  {
    domain: 'Liberal Arts',
    fields: [
      'History',
      'Literature',
      'Philosophy',
      'Art & Aesthetics',
      'Linguistics',
      'Sociology & Culture',
    ],
  },
  {
    domain: 'Entertainment',
    fields: ['Movies & Cinema', 'Music', 'Gaming', 'Sports', 'Pop Culture', 'Media & Journalism'],
  },
];

export const DEFAULT_TAXONOMY_ENTRIES: readonly DefaultTaxonomyEntry[] = DEFAULT_TAXONOMY.flatMap(
  ({ domain, fields }) => fields.map((field) => ({ domain, field })),
).map((entry, sortOrder) => ({ ...entry, sortOrder }));
