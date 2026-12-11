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
# The nginx image turns files in /etc/nginx/templates into config, filling in environment values.
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
