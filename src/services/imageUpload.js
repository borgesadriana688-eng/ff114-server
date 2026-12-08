'use strict';

/**
 * imageUpload — recebimento e validação das imagens de novidades/outdoors.
 *
 * Reformulado em 10/08/2026. O fluxo antigo era frágil por três motivos:
 *  1. Exigia `body.mime` idêntico ao prefixo do data URL, então qualquer
 *     divergência do navegador derrubava o upload.
 *  2. Não validava o conteúdo real do arquivo (apenas confiava no MIME).
 *  3. O limite de 8 MB era comparado após o base64 inflar ~33%, estourando o
 *     limite do express.json antes de chegar à validação.
 *
 * Agora o tipo é detectado pelos bytes de assinatura (magic numbers), o MIME
 * declarado é apenas uma dica, e aceitamos tanto data URL quanto base64 puro.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 8 * 1024 * 1024;

const SIGNATURES = [
  { extension: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { extension: 'jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { extension: 'gif', mime: 'image/gif', test: (b) => b.length > 6 && b.slice(0, 3).toString('latin1') === 'GIF' },
  {
    extension: 'webp',
    mime: 'image/webp',
    test: (b) => b.length > 12
      && b.slice(0, 4).toString('latin1') === 'RIFF'
      && b.slice(8, 12).toString('latin1') === 'WEBP'
  }
];

function detect(buffer) {
  return SIGNATURES.find((signature) => signature.test(buffer)) || null;
}

/**
 * Extrai o buffer de um corpo JSON. Aceita:
 *  - { data: 'data:image/png;base64,AAAA...' }
 *  - { data: 'AAAA...' } (base64 puro)
 */
function decodeBase64Payload(body = {}) {
  let encoded = String(body.data || body.image || '').trim();
  if (!encoded) throw new Error('Nenhuma imagem recebida');
  const dataUrl = encoded.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (dataUrl) encoded = dataUrl[3];
  encoded = encoded.replace(/\s/g, '');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length) throw new Error('A imagem enviada está vazia ou corrompida');
  return buffer;
}

function assertValid(buffer) {
  if (buffer.length > MAX_BYTES) {
    throw new Error(`A imagem tem ${(buffer.length / 1048576).toFixed(1)} MB e o limite é 8 MB`);
  }
  const signature = detect(buffer);
  if (!signature) {
    throw new Error('Formato não reconhecido. Envie um arquivo PNG, JPEG, WebP ou GIF válido.');
  }
  return signature;
}

/** Gera um nome de arquivo seguro preservando um trecho legível do original. */
function safeFileName(originalName, extension, digest) {
  const stem = String(originalName || '')
    .replace(/\.[^.]*$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .toLowerCase();
  const prefix = stem || 'imagem';
  return `${prefix}-${digest}.${extension}`;
}

function createUploader(targetDir, { publicPrefix = '/media/announcements' } = {}) {
  fs.mkdirSync(targetDir, { recursive: true });

  function saveBuffer(buffer, originalName = '') {
    const signature = assertValid(buffer);
    const digest = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
    const fileName = safeFileName(originalName, signature.extension, digest);
    const target = path.join(targetDir, fileName);
    // Mesmo conteúdo => mesmo nome: evita duplicar arquivos idênticos.
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, buffer, { mode: 0o644 });
    }
    return {
      url: `${publicPrefix}/${fileName}`,
      file_name: fileName,
      size: buffer.length,
      mime: signature.mime,
      extension: signature.extension
    };
  }

  function saveFromBody(body = {}) {
    const buffer = decodeBase64Payload(body);
    return saveBuffer(buffer, body.name || body.file_name || '');
  }

  /** Baixa uma imagem a partir de uma URL externa e a persiste localmente. */
  async function saveFromUrl(rawUrl, { timeoutMs = 15000 } = {}) {
    const url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('Informe uma URL http:// ou https:// válida');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
      if (!response.ok) throw new Error(`A URL respondeu HTTP ${response.status}`);
      const length = Number(response.headers.get('content-length') || 0);
      if (length && length > MAX_BYTES) throw new Error('A imagem remota excede 8 MB');
      const buffer = Buffer.from(await response.arrayBuffer());
      const fromPath = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
      return saveBuffer(buffer, fromPath);
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('A URL demorou demais para responder');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lista as imagens já enviadas, mais recentes primeiro. */
  function listFiles(limit = 200) {
    try {
      return fs.readdirSync(targetDir)
        .filter((name) => /\.(png|jpe?g|webp|gif)$/i.test(name))
        .map((name) => {
          const stats = fs.statSync(path.join(targetDir, name));
          return {
            file_name: name,
            url: `${publicPrefix}/${name}`,
            size: stats.size,
            modified_at: stats.mtimeMs
          };
        })
        .sort((a, b) => b.modified_at - a.modified_at)
        .slice(0, limit);
    } catch {
      return [];
    }
  }

  function removeFile(fileName) {
    const name = path.basename(String(fileName || ''));
    if (!name || !/\.(png|jpe?g|webp|gif)$/i.test(name)) throw new Error('Arquivo inválido');
    const target = path.join(targetDir, name);
    if (!target.startsWith(targetDir)) throw new Error('Caminho não permitido');
    if (!fs.existsSync(target)) return false;
    fs.unlinkSync(target);
    return true;
  }

  return { saveBuffer, saveFromBody, saveFromUrl, listFiles, removeFile, MAX_BYTES };
}

module.exports = { createUploader, detect, decodeBase64Payload, assertValid, MAX_BYTES };
