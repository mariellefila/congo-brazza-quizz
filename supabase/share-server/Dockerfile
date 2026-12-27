FROM node:24-bookworm-slim

WORKDIR /app/supabase/share-server
COPY supabase/share-server/package*.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY supabase/share-server/server.mjs supabase/share-server/score-image.mjs ./
COPY supabase/share-server/graphics/ ./graphics/
COPY rebuild/asette-catégorie/*.svg /app/rebuild/asette-catégorie/

COPY og/congo-brazza-quiz.png /app/og/congo-brazza-quiz.png

USER 1000:1000
CMD ["node", "server.mjs"]
