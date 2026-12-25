# Postgres 17 with PostGIS. The official postgis image has no arm64 build, so it is added from apt.
FROM postgres:17
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-17-postgis-3 \
    && rm -rf /var/lib/apt/lists/*
