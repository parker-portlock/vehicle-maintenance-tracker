#!/bin/sh
set -e

# Apply migrations (retry while the database starts up)
attempt=1
until alembic upgrade head; do
    attempt=$((attempt + 1))
    if [ "$attempt" -gt 30 ]; then
        echo "ERROR: database migrations failed after 30 attempts" >&2
        exit 1
    fi
    echo "Database migrations failed (attempt ${attempt}), retrying in 2s..."
    sleep 2
done

# --- TLS -----------------------------------------------------------------------
# nginx serves HTTPS when /etc/nginx/certs holds fullchain.pem and
# privkey.pem. Put your own certificate there (any provider), or set
# TLS_DOMAIN to have certbot request a Let's Encrypt certificate and a
# background loop renew it. Without a certificate the app serves plain
# HTTP, exactly as before.
CERT_DIR=/etc/nginx/certs
CERT_FILE=$CERT_DIR/fullchain.pem
KEY_FILE=$CERT_DIR/privkey.pem
ACME_WEBROOT=/var/www/acme
CONF_DIR=/usr/local/share/vmt
APP_CONF=/etc/nginx/http.d/app.conf

has_certs() {
    [ -f "$CERT_FILE" ] && [ -f "$KEY_FILE" ]
}

# Copy the Let's Encrypt certificate into place for nginx
install_certs() {
    live=/etc/letsencrypt/live/$TLS_DOMAIN
    if [ -f "$live/fullchain.pem" ] && [ -f "$live/privkey.pem" ]; then
        cp "$live/fullchain.pem" "$CERT_FILE" || return 1
        cp "$live/privkey.pem" "$KEY_FILE" || return 1
        return 0
    fi
    return 1
}

# Pick the nginx configuration: HTTPS when a certificate is present
render_config() {
    if has_certs; then
        cp "$CONF_DIR/nginx-tls.conf" "$APP_CONF"
    else
        cp "$CONF_DIR/nginx.conf" "$APP_CONF"
    fi
}

mkdir -p "$ACME_WEBROOT/.well-known/acme-challenge"
render_config

uvicorn app.main:app --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!
nginx -g "daemon off;" &
NGINX_PID=$!
trap 'kill $BACKEND_PID $NGINX_PID 2>/dev/null || true' EXIT INT TERM

# Request a Let's Encrypt certificate when the domain is set and no
# certificate is present yet. nginx is already serving the ACME
# challenge from the webroot, so Let's Encrypt can verify the domain.
if [ -n "$TLS_DOMAIN" ] && ! has_certs; then
    if install_certs; then
        echo "Using the existing Let's Encrypt certificate for $TLS_DOMAIN"
        render_config
        nginx -s reload
    else
        echo "Requesting a Let's Encrypt certificate for $TLS_DOMAIN ..."
        echo ok > "$ACME_WEBROOT/.well-known/acme-challenge/probe"
        i=0
        until wget -q --spider http://127.0.0.1/.well-known/acme-challenge/probe 2>/dev/null; do
            i=$((i + 1))
            if [ "$i" -gt 30 ]; then
                echo "WARNING: nginx did not come up; skipping the certificate request" >&2
                break
            fi
            sleep 1
        done
        if [ "$i" -le 30 ]; then
            if [ -n "$TLS_EMAIL" ]; then
                certbot certonly --webroot -w "$ACME_WEBROOT" -d "$TLS_DOMAIN" \
                    --non-interactive --agree-tos -m "$TLS_EMAIL" || true
            else
                certbot certonly --webroot -w "$ACME_WEBROOT" -d "$TLS_DOMAIN" \
                    --non-interactive --agree-tos \
                    --register-unsafely-without-email || true
            fi
            if install_certs; then
                echo "Certificate installed; switching to HTTPS"
                render_config
                nginx -s reload
            else
                echo "WARNING: could not obtain a certificate for $TLS_DOMAIN;" \
                    "the app keeps serving plain HTTP" >&2
            fi
        fi
    fi
fi

# Renewal loop: every 12 hours ask certbot to renew; when the
# certificate changed, install it and reload nginx.
if [ -n "$TLS_DOMAIN" ] && [ -d "/etc/letsencrypt/live/$TLS_DOMAIN" ]; then
    (
        while true; do
            sleep 43200
            live=/etc/letsencrypt/live/$TLS_DOMAIN
            before=$(cksum "$live/fullchain.pem" 2>/dev/null || echo missing)
            certbot renew --quiet || true
            after=$(cksum "$live/fullchain.pem" 2>/dev/null || echo missing)
            if [ "$before" != "$after" ] && [ "$after" != "missing" ]; then
                if install_certs; then
                    nginx -s reload || true
                    echo "Renewed the certificate for $TLS_DOMAIN"
                fi
            fi
        done
    ) &
fi

wait "$NGINX_PID"
