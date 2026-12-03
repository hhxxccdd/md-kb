FROM node:24.15.0-bookworm-slim AS build
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_API_ORIGIN=same-origin
RUN npm run build
ARG APP_VERSION=development
RUN node -e "require('fs').writeFileSync('dist/version.json', JSON.stringify({version:process.argv[1]}))" "$APP_VERSION"

FROM nginx:stable-alpine
ARG APP_VERSION=development
LABEL org.opencontainers.image.revision=$APP_VERSION
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
