# Applyra — portable fullstack (Express + React 19 + Supabase)
# Railway-friendly: Node 20, build the monorepo, then start the server,
# which also serves the built client in production.
FROM node:20-alpine

WORKDIR /app

# Install dependencies first (better layer caching).
COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm install --workspaces --include-workspace-root

# Copy the rest of the source and build both workspaces.
COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
