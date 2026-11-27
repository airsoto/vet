vetbotai.com, www.vetbotai.com {
    redir /qvet_hcvc /qvet_hcvc/ 308

    handle_path /qvet_hcvc/* {
        @qvet_api path /api/*
        reverse_proxy @qvet_api 127.0.0.1:8765 {
            header_up X-Real-IP {remote_host}
        }
        root * /var/www/qvet-hcvc
        file_server
    }

    handle {
        root * /opt/vet-ai/static
        file_server
    }
}

api.vetbotai.com {
    reverse_proxy 127.0.0.1:8000
}
