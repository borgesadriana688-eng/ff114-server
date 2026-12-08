const dgram = require('dgram');
const net = require('net');

// Evita consultar la IP a traves de un socket nuevo en cada respuesta HTTP.
// La configuracion publica siempre tiene prioridad sobre IPs de VPN o docker.
let cached = '';
let cacheUntil = 0;
let pending = null;

function getLocalIp() {
    for (const value of [process.env.PUBLIC_HOST, process.env.MATCH_PUBLIC_HOST]) {
        if (net.isIP(value || '') === 4) return Promise.resolve(value);
    }
    if (cached && Date.now() < cacheUntil) return Promise.resolve(cached);
    if (pending) return pending;
    pending = new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        let finished = false;
        const timer = setTimeout(() => settle(new Error('IP detection timeout')), 1800);
        timer.unref();
        function settle(error, value) {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            try { socket.close(); } catch (_) { /* socket already closed */ }
            if (error) reject(error);
            else {
                cached = value;
                cacheUntil = Date.now() + 60000;
                resolve(value);
            }
        }
        socket.once('error', error => settle(error));
        try {
            socket.connect(53, '8.8.8.8', () => {
                try { settle(null, socket.address().address); }
                catch (error) { settle(error); }
            });
        } catch (error) { settle(error); }
    }).finally(() => { pending = null; });
    return pending;
}

module.exports = { getLocalIp };
