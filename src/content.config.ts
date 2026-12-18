import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const research = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/research' }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    date: z.string().optional(),
    venue: z.string().optional(),
    image: z.string().optional(),
    github: z.string().nullable().optional(),
    paper: z.string().nullable().optional(),
    order: z.number().default(99),
    featured: z.boolean().default(false),
    todos: z.array(z.string()).default([]),
  }),
});

const projectSchema = z.object({
  title: z.string(),
  summary: z.string(),
  image: z.string().optional(),
  github: z.string().nullable().optional(),
  paper: z.string().nullable().optional(),
  tags: z.array(z.string()).default([]),
  order: z.number().default(99),
  featured: z.boolean().default(false),
  todos: z.array(z.string()).default([]),
});

const projects = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/projects' }),
  schema: projectSchema,
});

const personalProjects = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/personal-projects' }),
  schema: projectSchema,
});

const roleSchema = z.object({
  company: z.string(),
  role: z.string().default(''),
  start: z.string().default(''),
  end: z.string().optional(),
  location: z.string().optional(),
  logo: z.string().optional(),
  order: z.number().default(99),
  kind: z.enum(['full-time', 'internship', 'research', 'teaching']).default('full-time'),
  todos: z.array(z.string()).default([]),
});

const experience = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/experience' }),
  schema: roleSchema,
});

const appointments = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/appointments' }),
  schema: roleSchema,
});

const blog = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    draft: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
  }),
});

const photography = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/photography' }),
  schema: z.object({
    title: z.string(),
    caption: z.string().optional(),
    image: z.string(),
    location: z.string().optional(),
    date: z.string().optional(),
    placeholder: z.boolean().default(true),
    order: z.number().default(99),
  }),
});

const lab = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/lab' }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    status: z.enum(['idea', 'wip', 'shipped']).default('idea'),
    github: z.string().nullable().optional(),
    order: z.number().default(99),
    todos: z.array(z.string()).default([]),
  }),
});

export const collections = {
  research,
  projects,
  personalProjects,
  experience,
  appointments,
  blog,
  photography,
  lab,
};
