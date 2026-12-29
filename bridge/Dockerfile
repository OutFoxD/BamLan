# BamLan helper as a container (Raspberry Pi, NAS, home server). Printers announce themselves
# by UDP broadcast, which only reaches a container on the host network:
#   docker run -d --name bamlan-bridge --network host --restart unless-stopped ghcr.io/outfoxd/bamlan-bridge
# Then open http://<that machine>:7373, or https://protofox.at/bamlan with the helper address
# set to <that machine>:7373. Built by .github/workflows/android-apk.yml with each release.
FROM node:22-alpine
WORKDIR /app
COPY bamlan-bridge.cjs ./
COPY web ./web
ENV BAMLAN_HOST=0.0.0.0 BAMLAN_PORT=7373
USER node
EXPOSE 7373
CMD ["node", "bamlan-bridge.cjs"]
