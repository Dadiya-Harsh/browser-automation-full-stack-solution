# syntax=docker/dockerfile:1
ARG NODE_VERSION
ARG NGINX_VERSION

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:${NGINX_VERSION}-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY docker/40-portal-config.sh /docker-entrypoint.d/40-portal-config.sh
RUN chmod +x /docker-entrypoint.d/40-portal-config.sh
EXPOSE 80
