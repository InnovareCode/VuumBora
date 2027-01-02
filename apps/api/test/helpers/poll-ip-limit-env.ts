/** Importar ANTES de `./setup.js`: a barreira por endereço (1200 em produção) cai para 100, para o teste a atingir sem milhares de pedidos. */
process.env['APP_POLL_IP_RATE_LIMIT_MAX'] = '100';
