FROM ghcr.io/userver-framework/ubuntu-24.04-userver:v2.15 AS scryablya

USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
        curl libsodium-dev libutfcpp-dev sqlite3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

CMD ["bash"]

FROM scryablya AS dictionary
COPY sqlite/dictionary.sql sqlite/
COPY dictionary/ dictionary/
RUN set -eu; \
    mkdir -p dictionary/data; \
    archive=dictionary/data/dict.opcorpora.xml.bz2; \
    if [ ! -f "$archive" ]; then \
        curl -fsSL --retry 3 -o "$archive" \
            https://huggingface.co/datasets/SergeyShk/rumorph-opencorpora/resolve/b8b223d8f5118406c27b67715a91bdbf5c6f5626/dict.opcorpora.xml.bz2; \
    fi; \
    echo "f27150955c5f0978ece14348096f7d1380fc3564b08fdf99f129ede586309b6c  $archive" | sha256sum -c -; \
    python3 dictionary/import_opencorpora.py "$archive" dictionary/data/dictionary.sqlite3

FROM scryablya AS build
COPY src/ src/
RUN --mount=type=cache,target=/root/.cache/ccache \
    cmake -S src -B /build -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_EXPORT_COMPILE_COMMANDS=OFF -DUSERVER_FEATURE_TESTSUITE=OFF \
    && cmake --build /build --target userver-service --parallel 4 \
    && cp /build/userver-service /usr/local/bin/

FROM scryablya AS backend
RUN mkdir -p /workspace/data/sql && chown 1000:1000 /workspace/data/sql
COPY --from=build /usr/local/bin/userver-service /usr/local/bin/
COPY --from=dictionary /workspace/dictionary/data/dictionary.sqlite3 dictionary/data/
COPY static_config.yaml ./
COPY sqlite/users_1.sql sqlite/migrate_game_endings.sql sqlite/
COPY docker/sql_create_table.sh /usr/local/bin/
USER 1000:1000
CMD ["sh", "-c", "sql_create_table.sh && exec userver-service --config /workspace/static_config.yaml"]
