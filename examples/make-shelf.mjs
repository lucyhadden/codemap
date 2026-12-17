#!/usr/bin/env node
// Creates the "Shelf" demo repo (a tiny Next.js + Drizzle app) with four commits, so the example map
// has real history. Usage: node examples/make-shelf.mjs [dest]   (default: examples/shelf-repo)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dest = path.resolve(process.argv[2] ?? path.join(HERE, "shelf-repo"));
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });

// A deliberately fake key, assembled at runtime so no secret scanner trips on this repo.
// It is planted to prove Codemap redacts secrets from every output file.
const FAKE_KEY = ["sk", "live", "ABCDEFGH1234567890abcdefgh"].join("_");

const F = {
  "package.json": `{ "name": "shelf", "private": true, "dependencies": { "next": "15.0.0", "drizzle-orm": "0.30.0", "resend": "3.0.0" } }\n`,
  "tsconfig.json": `{\n  // path alias used across the app\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./*"] } },\n}\n`,
  "lib/utils.ts": `/** Small formatting helpers shared across the app. */\nexport const titleCase = (s: string) => s.replace(/\\b\\w/g, (c) => c.toUpperCase());\nexport const initials = (s: string) => s.split(" ").map((w) => w[0]).join("");\n`,
  "lib/schema.ts": `import { pgTable, serial, text, integer } from "drizzle-orm/pg-core";\n\nexport const authors = pgTable("authors", {\n  id: serial("id").primaryKey(),\n  name: text("name").notNull(),\n});\n\nexport const books = pgTable("books", {\n  id: serial("id").primaryKey(),\n  title: text("title").notNull(),\n  authorId: integer("author_id").references(() => authors.id),\n});\n`,
  "lib/db.ts": `// Database connection for the whole app.\nimport { drizzle } from "drizzle-orm/node-postgres";\nimport * as schema from "./schema";\n\nexport const db = drizzle(process.env.DATABASE_URL!, { schema });\n`,
  "app/api/books/route.ts": `import { db } from "@/lib/db";\nimport { books } from "@/lib/schema";\n\n/** GET /api/books lists every book. */\nexport async function GET() {\n  return Response.json(await db.select().from(books));\n}\n`,
  "app/page.tsx": `import { titleCase } from "@/lib/utils";\n\nexport default function Home() {\n  return <h1>{titleCase("my shelf")}</h1>;\n}\n`,
};

const steps = [
  { msg: "Start Shelf: schema, db and books API", date: "2026-01-05T10:00:00", files: { ...F, "app/page.tsx": F["app/page.tsx"] } },
  {
    msg: "Add the book list UI",
    date: "2026-01-12T10:00:00",
    files: {
      "components/BookCard.tsx": `/** One book on the shelf. */\nexport function BookCard({ title }: { title: string }) {\n  return <li>{title}</li>;\n}\n`,
      "components/BookList.tsx": `"use client";\nimport { useEffect, useState } from "react";\nimport { BookCard } from "./BookCard";\n\n/** Fetches and renders all books. */\nexport function BookList() {\n  const [books, setBooks] = useState<{ id: number; title: string }[]>([]);\n  useEffect(() => {\n    fetch("/api/books").then((r) => r.json()).then(setBooks);\n  }, []);\n  return <ul>{books.map((b) => <BookCard key={b.id} title={b.title} />)}</ul>;\n}\n`,
      "app/page.tsx": `import { titleCase } from "@/lib/utils";\nimport { BookList } from "@/components/BookList";\n\nexport default function Home() {\n  return (\n    <main>\n      <h1>{titleCase("my shelf")}</h1>\n      <BookList />\n    </main>\n  );\n}\n`,
    },
  },
  {
    msg: "Track loans and email reminders",
    date: "2026-01-19T10:00:00",
    files: {
      "lib/config.ts": `// Runtime configuration.\nexport const config = {\n  resendApiKey: "${FAKE_KEY}",\n  fromAddress: "shelf@example.com",\n};\n`,
      "lib/mailer.ts": `import { config } from "./config";\n\n/** Sends a reminder email through Resend. */\nexport async function sendReminder(to: string, title: string) {\n  await fetch("https://api.resend.com/emails", {\n    method: "POST",\n    headers: { Authorization: \`Bearer \${process.env.RESEND_KEY}\` },\n    body: JSON.stringify({ from: config.fromAddress, to, subject: \`Return \${title}\` }),\n  });\n}\n`,
      "lib/schema.ts": F["lib/schema.ts"] + `\nexport const loans = pgTable("loans", {\n  id: serial("id").primaryKey(),\n  bookId: integer("book_id").references(() => books.id),\n  borrower: text("borrower").notNull(),\n});\n`,
    },
  },
  {
    msg: "Show initials on cards and list loans in the API",
    date: "2026-01-26T10:00:00",
    files: {
      "components/BookCard.tsx": `import { initials } from "@/lib/utils";\n\n/** One book on the shelf. */\nexport function BookCard({ title }: { title: string }) {\n  return <li title={initials(title)}>{title}</li>;\n}\n`,
      "app/api/books/route.ts": `import { db } from "@/lib/db";\nimport { books, loans } from "@/lib/schema";\nimport { sendReminder } from "@/lib/mailer";\n\n/** GET /api/books lists every book and its open loans. */\nexport async function GET() {\n  const all = await db.select().from(books);\n  const out = await db.select().from(loans);\n  if (out.length > 5) await sendReminder("team@example.com", "overdue books");\n  return Response.json({ all, out });\n}\n`,
    },
  },
  {
    msg: "Schedule overdue reminders",
    date: "2026-02-02T10:00:00",
    files: {
      "lib/reminders.ts": `import { sendReminder } from "./mailer";\nimport { titleCase } from "@/lib/utils";\n\n/** Decides when a loan reminder is due. */\nexport const dueIn = (days: number) => days * 86_400_000;\nexport async function remindIfOverdue(to: string, title: string, days: number) {\n  if (days > 14) await sendReminder(to, titleCase(title));\n}\n`,
      "lib/mailer.ts": `import { config } from "./config";\nimport { dueIn } from "./reminders";\nimport { titleCase } from "@/lib/utils";\n\nexport const quietHours = dueIn(1);\n\n/** Sends a reminder email through Resend. */\nexport async function sendReminder(to: string, title: string) {\n  await fetch("https://api.resend.com/emails", {\n    method: "POST",\n    headers: { Authorization: \`Bearer \${process.env.RESEND_KEY}\` },\n    body: JSON.stringify({ from: config.fromAddress, to, subject: \`Return \${titleCase(title)}\` }),\n  });\n}\n`,
    },
  },
  {
    msg: "Use the shared helpers in the list and the API",
    date: "2026-02-09T10:00:00",
    files: {
      "components/BookList.tsx": `"use client";\nimport { useEffect, useState } from "react";\nimport { BookCard } from "./BookCard";\nimport { titleCase } from "@/lib/utils";\n\n/** Fetches and renders all books. */\nexport function BookList() {\n  const [books, setBooks] = useState<{ id: number; title: string }[]>([]);\n  useEffect(() => {\n    fetch("/api/books").then((r) => r.json()).then((d) => setBooks(d.all.map((b: { id: number; title: string }) => ({ ...b, title: titleCase(b.title) }))));\n  }, []);\n  return <ul>{books.map((b) => <BookCard key={b.id} title={b.title} />)}</ul>;\n}\n`,
      "app/api/books/route.ts": `import { db } from "@/lib/db";\nimport { books, loans } from "@/lib/schema";\nimport { remindIfOverdue } from "@/lib/reminders";\nimport { titleCase } from "@/lib/utils";\n\n/** GET /api/books lists every book and its open loans. */\nexport async function GET() {\n  const all = (await db.select().from(books)).map((b) => ({ ...b, title: titleCase(b.title) }));\n  const out = await db.select().from(loans);\n  if (out.length > 5) await remindIfOverdue("team@example.com", "overdue books", 20);\n  return Response.json({ all, out });\n}\n`,
    },
  },
];

const git = (args, env = {}) => {
  const r = spawnSync("git", args, { cwd: dest, env: { ...process.env, ...env }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
};
git(["init", "-q", "-b", "main"]);
for (const s of steps) {
  for (const [p, c] of Object.entries(s.files)) {
    fs.mkdirSync(path.dirname(path.join(dest, p)), { recursive: true });
    fs.writeFileSync(path.join(dest, p), c);
  }
  const d = s.date;
  git(["add", "-A"]);
  git(["-c", "user.name=Codemap Example", "-c", "user.email=example@example.com", "commit", "-q", "-m", s.msg], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
}
console.log(`Shelf demo repo written to ${dest}`);
