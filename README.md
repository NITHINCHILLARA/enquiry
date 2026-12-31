# Enquiry Form (Next.js, Tailwind CSS, Fastify, Neon PostgreSQL)

Needs Node.js 22.9 or newer and a free Neon project.

## 1. API (terminal 1)
    cd api
    npm install
    cp .env.example .env     # paste your Neon connection string into DATABASE_URL
    npm run db:init          # creates the table
    npm run dev              # http://localhost:4000

## 2. Website (terminal 2)
    cd web
    npm install
    cp .env.example .env.local
    npm run dev              # http://localhost:3000

## Test
Submit the form, then run this in the Neon SQL Editor:

    SELECT * FROM enquiries ORDER BY id DESC;

## Deploy
- Web: set NEXT_PUBLIC_API_URL to the public API URL before building.
- API: set DATABASE_URL, CORS_ORIGIN (your website URL, no trailing slash) and PORT.
  Start it with `node server.js`.
- Behind a hosting proxy, set Fastify's `trustProxy` option so rate limiting sees each visitor's IP.

## Link to the existing Neon project (replaces copying the connection string)
    npm i -g neon
    cd api
    neon login
    neon init -y --agent claude-code --org-id org-autumn-cloud-61438129 --project-id sparkling-thunder-69062103
    npm run db:init
