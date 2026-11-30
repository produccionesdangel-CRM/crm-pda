/*
 * verificar-impresion-contrato.mjs — imprimir un contrato recién guardado
 * ---------------------------------------------------------------------------
 * Reporte de Jorge (30/11/2026):
 *   1. Al guardar un contrato y mandarlo a imprimir enseguida, el asistente de
 *      impresión abría "como si no encontrara el documento".
 *   2. Al recargar, el contrato salía pero con una HOJA VACÍA delante (el
 *      contrato quedaba en la segunda hoja).
 *   3. El LOGO no aparecía hasta cerrar, recargar con F5, buscar el contrato y
 *      volver a imprimir.
 *
 * Causas que comprueba este arnés:
 *   · La app entera (.app-container, 100vh) seguía en el flujo de impresión y
 *     ocupaba la primera página; con los fondos apagados se veía en blanco.
 *   · window.print() se llamaba en el mismo instante en que se armaba la hoja:
 *     el <img> del logo todavía no estaba cargado.
 *   · La hidratación F2 reemplazaba clientes[].contratos con la foto de la
 *     nube. Si esa foto aún no tenía el contrato recién guardado, el contrato
 *     desaparecía de memoria y "Imprimir" decía "Contrato no encontrado".
 *
 * Cómo se corre:  node pruebas\verificar-impresion-contrato.mjs
 * (opcional)      CRM_ARCHIVO=<ruta al index.html>
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const PAGINA = process.env.CRM_ARCHIVO ? path.resolve(process.env.CRM_ARCHIVO) : path.join(RAIZ, 'index.html');
const PUERTO = Number(process.env.CRM_PUERTO_CDP || 9433);
const dormir = (ms) => new Promise(r => setTimeout(r, ms));

let fallos = 0;
const revisar = (ok, texto) => { if (!ok) fallos++; console.log('   ' + (ok ? 'OK   ' : 'FALLA') + '  ' + texto); };

function buscarChrome() {
  for (const c of ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')]) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No encontré Chrome');
}

async function esperarCDP(msMax = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < msMax) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${PUERTO}/json/list`)).json();
      const p = lista.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (p) return p;
    } catch (e) { }
    await dormir(250);
  }
  throw new Error('Chrome no abrió el puerto');
}

function crearCliente(ws) {
  let id = 0; const pendientes = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendientes.has(m.id)) {
      const { resolver, rechazar } = pendientes.get(m.id); pendientes.delete(m.id);
      m.error ? rechazar(new Error(m.method + ' → ' + JSON.stringify(m.error))) : resolver(m.result);
    }
  });
  const enviar = (method, params = {}) => new Promise((resolver, rechazar) => {
    const mid = ++id; pendientes.set(mid, { resolver, rechazar });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  return { enviar };
}

async function evaluar(cdp, expresion) {
  const r = await cdp.enviar('Runtime.evaluate', { expression: expresion, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('Error en la página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

async function esperarA(cdp, expresion, msMax = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < msMax) {
    if (await evaluar(cdp, expresion)) return true;
    await dormir(100);
  }
  return false;
}

const SEMILLA = `
  paquetes = [ { id: 'paq-1', nombre: 'Paquete Princesa', descripcion: 'Boda', precio: 8950, descuento: 0, vigencia: '2026-12-31', fechaRegistro: '2026-01-01', items: [] } ];
  serviciosAdicionales = [];
  clientes = [ { id: 'cli-1', nombre: 'Jorge Prueba', telefono: '8781112233', email: 'jorge@correo.com', estado: 'Activo', fechaRegistro: '2026-01-01',
    contratos: [ { id: 'con-1', clienteId: 'cli-1', clienteNombre: 'Jorge Prueba', festejado: 'Ximena XV',
      tipo: 'paquete', paqueteId: 'paq-1', serviciosIds: [], precioBase: 8950, precioFinal: 8950, descuentoMonto: 0,
      cargos: [], pagos: [ { id: 'pag-1', monto: 2000, fecha: '2026-08-25 18:50', codigo: 'PDA-9001', nota: 'Anticipo' } ],
      estado: 'Pendiente', fechaEvento: '2027-05-23', horaEvento: '17:00', fechaContrato: '2026-01-15', notas: 'Nota de prueba' } ] } ];
  prospectos = []; tareas = []; campanias = []; participaciones = []; historial = []; papelera = [];
`;

async function main() {
  if (!fs.existsSync(PAGINA)) throw new Error('Falta: ' + PAGINA);
  const carpeta = path.join(os.tmpdir(), 'crm-verif-impresion');
  try { fs.rmSync(carpeta, { recursive: true, force: true }); } catch (e) { }
  const chrome = spawn(buscarChrome(), ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--allow-file-access-from-files', '--remote-debugging-port=' + PUERTO,
    '--user-data-dir=' + carpeta, 'about:blank'], { stdio: 'ignore' });

  try {
    const pagina = await esperarCDP();
    const ws = new WebSocket(pagina.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    const cdp = crearCliente(ws);
    await cdp.enviar('Page.enable'); await cdp.enviar('Runtime.enable'); await cdp.enviar('Network.enable');
    await cdp.enviar('Network.setBlockedURLs', { urls: ['*firebaseio.com*', '*firebasedatabase.app*', '*firebaseapp.com*', '*gstatic.com*', '*googleapis.com*', '*cdn.jsdelivr.net*'] });
    await cdp.enviar('Emulation.setDeviceMetricsOverride', { width: 1400, height: 950, deviceScaleFactor: 1, mobile: false });
    await cdp.enviar('Page.navigate', { url: 'file:///' + PAGINA.replace(/\\/g, '/') });
    await dormir(4500);

    const montar = await evaluar(cdp, `(function () {
      try {
        if (typeof firebase !== 'undefined') return 'ABORTADO: firebase se cargó';
        ${SEMILLA}
        usuarioActual = { nombre: 'Jorge', rol: 'Administrador', admin: true, email: 'prueba@local' };
        ocultarPantallaLogin(); actualizarUIUsuario(); aplicarRestriccionesPorRol(); conectarEventListenersApp();
        window.__printLlamado = 0;
        window.print = function () { window.__printLlamado++; };
        return 'ok';
      } catch (e) { return 'error: ' + e.message; }
    })()`);
    console.log('Archivo: ' + PAGINA);
    if (montar !== 'ok') throw new Error('No se pudo montar: ' + montar);

    const logo = JSON.parse(await evaluar(cdp, `JSON.stringify({
      esDataUri: String(LOGO_EMBEBIDO || '').indexOf('data:image/jpeg;base64,') === 0,
      pesa: String(LOGO_EMBEBIDO || '').length,
      precargado: LOGO_PRECARGADO.complete && LOGO_PRECARGADO.naturalWidth > 0
    })`));
    console.log('\n0) El logo va dentro del archivo (sin internet)');
    revisar(logo.esDataUri, 'LOGO_EMBEBIDO es un data URI JPEG (' + logo.pesa + ' caracteres)');
    revisar(logo.precargado, 'el logo precargado sale del archivo, sin pedirlo al CDN');
    const canvasLogo = await evaluar(cdp, `(function () {
      try {
        var cv = document.createElement('canvas'); cv.width = 10; cv.height = 10;
        cv.getContext('2d').drawImage(LOGO_PRECARGADO, 0, 0, 10, 10);
        return cv.toDataURL('image/png').indexOf('data:image/png') === 0;
      } catch (e) { return 'error: ' + e.message; }
    })()`);
    revisar(canvasLogo === true, 'el logo embebido también se dibuja en el comprobante de pago (sin CORS)');

    console.log('\n1) Imprimir un contrato existente');
    await evaluar(cdp, `(function () { generarVistaImpresion('cli-1', 'con-1'); return 1; })()`);
    const llego = await esperarA(cdp, 'window.__printLlamado > 0', 5000);
    const estado = JSON.parse(await evaluar(cdp, `(function () {
      var img = document.querySelector('#impresion-contenedor img');
      return JSON.stringify({
        printLlamado: window.__printLlamado,
        logoCompleto: img ? img.complete : null,
        logoAncho: img ? img.naturalWidth : null,
        logoEsDataUri: img ? String(img.src).indexOf('data:image/jpeg;base64,') === 0 : false,
        claseImprimiendo: document.body.classList.contains('imprimiendo'),
        titulo: document.title
      });
    })()`));
    revisar(llego && estado.printLlamado === 1, 'window.print() se llamó una vez');
    revisar(estado.logoCompleto === true && estado.logoAncho > 0, 'el logo ya estaba cargado al imprimir (naturalWidth=' + estado.logoAncho + ')');
    revisar(estado.logoEsDataUri === true, 'la hoja imprime el logo incrustado, sin pedirlo a internet');
    revisar(estado.claseImprimiendo === true, 'el body lleva la clase "imprimiendo" para el CSS de impresión');
    revisar(/^Contrato - /.test(estado.titulo), 'el título del documento es el del contrato');

    /* La función limpia a los 500 ms. Se vuelve a mostrar para medir el layout. */
    await evaluar(cdp, `(function () {
      document.getElementById('impresion-contenedor').style.display = 'block';
      document.body.classList.add('imprimiendo');
      return 1;
    })()`);
    await cdp.enviar('Emulation.setEmulatedMedia', { media: 'print' });
    await dormir(300);
    const layout = JSON.parse(await evaluar(cdp, `(function () {
      var app = document.querySelector('.app-container');
      var cont = document.getElementById('impresion-contenedor');
      var rApp = app ? app.getBoundingClientRect() : null;
      var rCont = cont ? cont.getBoundingClientRect() : null;
      return JSON.stringify({
        app: rApp ? { display: getComputedStyle(app).display } : null,
        cont: rCont ? { top: Math.round(rCont.top) } : null
      });
    })()`));
    revisar(!!layout.app && layout.app.display === 'none', 'la app NO se imprime (display:none)');
    revisar(!!layout.cont && layout.cont.top === 0, 'la hoja del contrato empieza en la primera página');
    const seccion = JSON.parse(await evaluar(cdp, `(function () {
      var s = document.querySelector('.hoja-contrato .seccion');
      if (!s) return JSON.stringify({ hay: false });
      var cs = getComputedStyle(s);
      return JSON.stringify({ hay: true, animacion: cs.animationName, opacidad: cs.opacity });
    })()`));
    revisar(seccion.hay && seccion.animacion === 'none' && seccion.opacidad === '1',
      'las secciones del contrato no se animan: el texto sale sólido al imprimir (antes salía casi blanco)');

    const pdf = await cdp.enviar('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    const paginas = (Buffer.from(pdf.data, 'base64').toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    revisar(paginas === 1, 'el contrato sale en UNA sola hoja (antes salían 2 con la primera "vacía")');

    await cdp.enviar('Emulation.setEmulatedMedia', { media: '' });
    await dormir(800);
    const limpio = JSON.parse(await evaluar(cdp, `JSON.stringify({
      clase: document.body.classList.contains('imprimiendo'),
      display: document.getElementById('impresion-contenedor').style.display,
      titulo: document.title
    })`));
    revisar(limpio.clase === false && limpio.display === 'none', 'al cerrar se quita la clase y se oculta la hoja');

    console.log('\n2) Guardar un contrato NUEVO y imprimirlo mientras la nube aún no lo tiene');
    /* Nube simulada: la escritura a contratos/ tarda 2.5 s a propósito. */
    const montarNube = await evaluar(cdp, `(function () {
      estadoSync.modo = 'local';               /* sin ciclo completo de Firebase */
      window.__f2 = { contratos: {}, movimientos: {}, escrituraTerminada: false };
      function snap(v) { return { val: function () { return v === undefined ? null : v; }, exists: function () { return v !== null && v !== undefined; } }; }
      database = {
        ref: function (ruta) {
          var partes = String(ruta).split('/');
          var raiz = partes[0];
          var id = partes[1] || null;
          return {
            once: function () {
              if (id === null) return Promise.resolve(snap(window.__f2[raiz]));
              return Promise.resolve(snap(window.__f2[raiz] && window.__f2[raiz][id]));
            },
            set: function (valor) {
              if (raiz === 'contratos') {
                return new Promise(function (resolver) {
                  setTimeout(function () {
                    window.__f2.contratos[id] = valor;
                    window.__f2.escrituraTerminada = true;
                    resolver();
                  }, 2500);
                });
              }
              window.__f2[raiz] = window.__f2[raiz] || {};
              window.__f2[raiz][id] = valor;
              return Promise.resolve();
            },
            update: function () { return Promise.resolve(); },
            on: function () {}, off: function () {}, remove: function () { return Promise.resolve(); }
          };
        }
      };
      cerrarModal();
      mostrarFormularioContrato('cli-1', 'Nuevo Contrato', null);
      document.getElementById('contrato-festejado').value = 'Festejada del Bug';
      document.getElementById('contrato-fecha-evento').value = '2027-08-20';
      var ps = document.getElementById('contrato-paquete');
      ps.value = 'paq-1';
      ps.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('form-contrato').requestSubmit();
      var b = document.getElementById('btn-confirmar-financiero'); if (b) b.click();
      return 'ok';
    })()`);
    if (montarNube !== 'ok') throw new Error('No se pudo montar la nube simulada');
    await dormir(900);

    const guardado = JSON.parse(await evaluar(cdp, `(function () {
      var c = clientes[0].contratos.filter(function (x) { return x.festejado === 'Festejada del Bug'; })[0];
      return JSON.stringify({ existe: !!c, id: c ? c.id : null, pendiente: c ? !!contratosF2Pendientes[c.id] : null,
        enNube: c ? !!window.__f2.contratos[c.id] : null });
    })()`));
    revisar(guardado.existe === true, 'el contrato nuevo quedó guardado en el cliente');
    revisar(guardado.pendiente === true && guardado.enNube === false, 'la escritura a contratos/ sigue en vuelo (pendiente)');

    /* La hidratación F2 llega con una foto de la nube que aún NO tiene el contrato. */
    const trasHidratar = JSON.parse(await evaluar(cdp, `(function () {
      var c = clientes[0].contratos.filter(function (x) { return x.festejado === 'Festejada del Bug'; })[0];
      return hidratarF2().then(function () {
        var c2 = clientes[0].contratos.filter(function (x) { return x.festejado === 'Festejada del Bug'; })[0];
        return JSON.stringify({ antes: !!c, despues: !!c2, id: c2 ? c2.id : null });
      });
    })()`));
    revisar(trasHidratar.antes && trasHidratar.despues, 'el contrato NO desaparece cuando la hidratación F2 todavía no lo tiene');

    /* Y se puede imprimir en ese mismo momento, sin "Contrato no encontrado". */
    await evaluar(cdp, `(function () { window.__printLlamado = 0; return 1; })()`);
    await evaluar(cdp, `(function () { generarVistaImpresion('cli-1', '${guardado.id}'); return 1; })()`);
    const imprimioNuevo = await esperarA(cdp, 'window.__printLlamado > 0', 5000);
    revisar(imprimioNuevo, 'el contrato recién guardado SÍ se manda a imprimir (antes decía "Contrato no encontrado")');

    /* Deja terminar la escritura F2 y comprueba que la hidratación ya lo trae de la nube. */
    await esperarA(cdp, 'window.__f2.escrituraTerminada === true', 6000);
    await dormir(300);
    const final = JSON.parse(await evaluar(cdp, `(function () {
      var c = clientes[0].contratos.filter(function (x) { return x.festejado === 'Festejada del Bug'; })[0];
      return JSON.stringify({
        enNube: !!window.__f2.contratos['${guardado.id}'],
        pendiente: !!contratosF2Pendientes['${guardado.id}'],
        sigue: !!c
      });
    })()`));
    revisar(final.enNube === true, 'la escritura a contratos/ terminó y el contrato quedó en la nube');
    revisar(final.pendiente === false, 'la marca de pendiente se limpió al confirmar la nube');
    revisar(final.sigue === true, 'el contrato sigue en el cliente');

    ws.close();
  } finally {
    try { chrome.kill(); } catch (e) { }
  }
  console.log('\n' + (fallos === 0 ? 'TODO EN VERDE' : fallos + ' FALLA(S)'));
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch(e => { console.error('FALLO:', e.message); process.exit(1); });
