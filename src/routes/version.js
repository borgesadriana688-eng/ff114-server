const express = require('express');
const router = express.Router();
const service = require('../services/exampleService');
const config = require('../../config/default');
const { RELEASE_VERSION } = require('../services/clientRelease');
// ver.php redirects the client to the LOGIN server (port 3001) next, so
// server_url below points there, not at this live server (3000).
const loginPort = config.ports.login;
// When LOGIN_DOMAIN is set (edge / Traefik), point the client at that domain over
// TLS; otherwise fall back to the derived LAN IP + login port (dev / no edge).
// A bare domain gets https://; include a scheme in the env to override it.
const loginDomain = (config.domains && config.domains.login) || '';
const version = process.env.GAME_VERSION || config.version || '1.114.1';
const cdnUrl = process.env.CDN_URL || 'https://dl.cdn.freefiremobile.com/live/ABHotUpdates/';
// The 1.114.1 (OB50) localization asset matches optionallocres 46 (released 23 Jul 2025).
const remoteOptionVersion = process.env.REMOTE_OPTION_VERSION || 'optionallocres:46';
const { getLocalIp } = require('../utils/address');

function loginServerUrl(localIp) {
    if (!loginDomain) return 'http://' + localIp + ':' + loginPort + '/';
    const base = loginDomain.includes('://') ? loginDomain : 'https://' + loginDomain;
    return base.endsWith('/') ? base : base + '/';
}

async function versionHandler(req, res) {
    const requestIp = req.headers['x-forwarded-for'] || req.ip;
    const localIp = loginDomain ? '' : await getLocalIp();
    const data = {
        "appstore_url": "https://play.google.com/store/apps/details?id=com.dts.freefireth",
        "billboard_msg": "",
        "cdn_url": cdnUrl,
        "client_ip": requestIp,
        "code": 0,
        "country_code": "BR",
        "force_to_restart_app": false,
        "gdpr_version": 2,
        "is_firewall_open": false,
        "is_review_server": false,
        "is_server_open": true,
        "maintenance_announcement": "",
        "maintenance_region": "",
        "remote_option_version": remoteOptionVersion,
        "remote_version": version,
        // 1.99.1 checks this separately from the downloadable resource version.
        "latest_release_version": RELEASE_VERSION,
        "is_update_btn_show": false,
        "server_url": loginServerUrl(localIp)
    };
    res.json(data);
}

// The supplied Android localConfig uses /live/ as verAddr, while the legacy
// client path is /live/ver.php. Both paths return the same version payload.
router.get('/ver.php', versionHandler);
router.get('/', versionHandler);

module.exports = router;
