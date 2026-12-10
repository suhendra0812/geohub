# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Optional extra CA for TLS-inspecting proxies (never disable TLS verification):
#   docker build --secret id=extra_ca,src=path/to/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,target=/root/.npm \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi && \
    npm ci --no-audit --no-fund
COPY . .
ARG APP_VERSION=""
ENV VITE_APP_VERSION=${APP_VERSION}
RUN npm run typecheck && npm run build

# QGIS plugin repository: zip the plugin (build context `qgisplugin`, see docker-compose.yml).
FROM python:3.12-alpine AS qgis
COPY --from=qgisplugin . /src
RUN python /src/scripts/make_zip.py --out /out --build-dir /tmp/qgis-build && \
    version="$(python -c "import configparser; c = configparser.ConfigParser(); c.read('/src/src/geohub_qgis/metadata.txt', encoding='utf-8'); print(c['general']['version'])")" && \
    sed "s/@VERSION@/${version}/g" /src/plugins.xml.template > /out/plugins.xml.template

# Unprivileged nginx (listens on 8080, runs as uid 101).
FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=qgis /out/*.zip /usr/share/nginx/qgis/
COPY --from=qgis /out/plugins.xml.template /etc/geohub/plugins.xml.template
COPY --chmod=0755 docker-entrypoint.d/40-geohub-qgis.sh /docker-entrypoint.d/40-geohub-qgis.sh
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
