# CozyVTT proxy: the nginx that stands in front of the frontend and backend
# containers, with CozyVTT's settings inside it.
#
# The image is nginx's own with three files added, and nothing is run to make
# it, so it is the same on every kind of processor apart from its base:
#
#   nginx.conf             the template the image's entrypoint renders to
#                          /etc/nginx/conf.d/default.conf when it starts
#   locations.conf         the proxying rules, included by the HTTP server and
#                          by an HTTPS server written in nginx/conf.d/
#   trusted-proxies.envsh  run by the entrypoint before it renders the
#                          template; it must be executable, or the entrypoint
#                          passes it by
#
# nginx/.dockerignore lets the build see those three files and no others, so
# a certificate's key in nginx/certs or a file of your own in nginx/conf.d
# never reaches the builder or the image. A backend test holds this file and
# that list to each other, and the nginx line below to the frontend image's.
FROM nginx:1.30-alpine

# No mode is set on these two: a mode given here is given to the folder
# COPY makes for the file as well, which would then lack its search bit.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY locations.conf /etc/nginx/cozyvtt/locations.conf
COPY --chmod=755 trusted-proxies.envsh /docker-entrypoint.d/19-cozyvtt-trusted-proxies.envsh

# What a registry or `docker inspect` shows for the image. The version and
# the commit are given when the image is built for publishing, and are empty
# on a build of your own.
ARG COZYVTT_VERSION=""
ARG COZYVTT_REVISION=""
LABEL org.opencontainers.image.title="CozyVTT proxy" \
      org.opencontainers.image.description="The nginx in front of the CozyVTT frontend and backend images, with CozyVTT's proxy settings. Run with them, as docker-compose.yml in the repository does." \
      org.opencontainers.image.source="https://github.com/CheekyChinchilla/CozyVTT" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${COZYVTT_VERSION}" \
      org.opencontainers.image.revision="${COZYVTT_REVISION}"
