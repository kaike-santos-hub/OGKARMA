
const OGCheckout = (() => {

  
    const CONFIG = {
        chavePix: "+5511949912949",    
        nomeRecebedor: "OG KARMA",      
        cidadeRecebedor: "SAO PAULO",   
        descontoPix: 0.05,               
        parcelasMax: 3,                 
      
        entregas: [
            { id: "padrao", nome: "Entrega", detalhe: "A loja confirma o valor do frete pelo WhatsApp.", valor: null }
        ],
        processarCartao: null
    };


    function crc16(s) {
        let crc = 0xFFFF;
        for (let k = 0; k < s.length; k++) {
            crc ^= s.charCodeAt(k) << 8;
            for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
            crc &= 0xFFFF;
        }
        return crc.toString(16).toUpperCase().padStart(4, "0");
    }

    function semAcento(t, max) {
        return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7E]/g, "").toUpperCase().slice(0, max);
    }

    function montarPix({ chave, nome, cidade, valor, txid }) {
        const f = (id, v) => id + String(v.length).padStart(2, "0") + v;
        const conta = f("00", "br.gov.bcb.pix") + f("01", chave);
        const p = f("00", "01") + f("01", "11") + f("26", conta) + f("52", "0000") + f("53", "986") +
            (valor > 0 ? f("54", valor.toFixed(2)) : "") + f("58", "BR") +
            f("59", semAcento(nome, 25)) + f("60", semAcento(cidade, 15)) +
            f("62", f("05", (txid || "***").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***")) + "6304";
        return p + crc16(p);
    }

    const ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
    const BLOCOS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

    function gfMul(x, y) {
        let z = 0;
        for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
        return z;
    }
    function rsDivisor(grau) {
        const r = new Array(grau).fill(0); r[grau - 1] = 1;
        let raiz = 1;
        for (let i = 0; i < grau; i++) {
            for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], raiz); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
            raiz = gfMul(raiz, 2);
        }
        return r;
    }
    function rsResto(dados, div) {
        const r = div.map(() => 0);
        for (const b of dados) {
            const fator = b ^ r.shift(); r.push(0);
            div.forEach((c, i) => { r[i] ^= gfMul(c, fator); });
        }
        return r;
    }
    function modulosDados(v) {
        let r = (16 * v + 128) * v + 64;
        if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; }
        return r;
    }

    function gerarQR(texto) {
        const bytes = Array.from(new TextEncoder().encode(texto));
        let ver = 1;
        for (; ver <= 20; ver++) {
            const dadosCw = Math.floor(modulosDados(ver) / 8) - ECC_M[ver] * BLOCOS_M[ver];
            if (4 + (ver <= 9 ? 8 : 16) + 8 * bytes.length <= dadosCw * 8) break;
        }
        if (ver > 20) throw new Error("Texto grande demais para o QR Code");

        const bits = [];
        const poe = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
        poe(4, 4); poe(bytes.length, ver <= 9 ? 8 : 16); bytes.forEach(b => poe(b, 8));
        const dadosCw = Math.floor(modulosDados(ver) / 8) - ECC_M[ver] * BLOCOS_M[ver];
        poe(0, Math.min(4, dadosCw * 8 - bits.length));
        while (bits.length % 8) bits.push(0);
        const dados = [];
        for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; dados.push(b); }
        for (let pad = 0xEC; dados.length < dadosCw; pad ^= 0xEC ^ 0x11) dados.push(pad);


        const nBlocos = BLOCOS_M[ver], eccLen = ECC_M[ver];
        const bruto = Math.floor(modulosDados(ver) / 8);
        const curtos = nBlocos - (bruto % nBlocos), lenCurto = Math.floor(bruto / nBlocos);
        const div = rsDivisor(eccLen), blocos = [];
        for (let i = 0, k = 0; i < nBlocos; i++) {
            const d = dados.slice(k, k + lenCurto - eccLen + (i < curtos ? 0 : 1)); k += d.length;
            const ecc = rsResto(d, div);
            if (i < curtos) d.push(0);
            blocos.push(d.concat(ecc));
        }
        const final = [];
        for (let i = 0; i < blocos[0].length; i++)
            blocos.forEach((b, j) => { if (i !== lenCurto - eccLen || j >= curtos) final.push(b[i]); });

        // matriz
        const tam = ver * 4 + 17;
        const mod = Array.from({ length: tam }, () => new Array(tam).fill(false));
        const fun = Array.from({ length: tam }, () => new Array(tam).fill(false));
        const set = (x, y, v) => { mod[y][x] = v; fun[y][x] = true; };
        const bit = (n, i) => ((n >>> i) & 1) !== 0;

        for (let i = 0; i < tam; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
        const finder = (x, y) => {
            for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
                const d = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy;
                if (xx >= 0 && xx < tam && yy >= 0 && yy < tam) set(xx, yy, d !== 2 && d !== 4);
            }
        };
        finder(3, 3); finder(tam - 4, 3); finder(3, tam - 4);
        if (ver > 1) {
            const n = Math.floor(ver / 7) + 2;
            const passo = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
            const pos = [6];
            for (let p = tam - 7; pos.length < n; p -= passo) pos.splice(1, 0, p);
            for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
                if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
                for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
                    set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
            }
        }
        const formato = (mask) => {
            const d = (0 << 3) | mask; // nível M = 0
            let rem = d;
            for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
            const b = ((d << 10) | rem) ^ 0x5412;
            for (let i = 0; i <= 5; i++) set(8, i, bit(b, i));
            set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
            for (let i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
            for (let i = 0; i < 8; i++) set(tam - 1 - i, 8, bit(b, i));
            for (let i = 8; i < 15; i++) set(8, tam - 15 + i, bit(b, i));
            set(8, tam - 8, true);
        };
        formato(0);
        if (ver >= 7) {
            let rem = ver;
            for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
            const b = (ver << 12) | rem;
            for (let i = 0; i < 18; i++) {
                const a = tam - 11 + (i % 3), c = Math.floor(i / 3);
                set(a, c, bit(b, i)); set(c, a, bit(b, i));
            }
        }

        let idx = 0;
        for (let dir = tam - 1; dir >= 1; dir -= 2) {
            if (dir === 6) dir = 5;
            for (let vert = 0; vert < tam; vert++) for (let j = 0; j < 2; j++) {
                const x = dir - j, sobe = ((dir + 1) & 2) === 0, y = sobe ? tam - 1 - vert : vert;
                if (!fun[y][x] && idx < final.length * 8) { mod[y][x] = bit(final[idx >>> 3], 7 - (idx & 7)); idx++; }
            }
        }

        const mascara = (m) => {
            for (let y = 0; y < tam; y++) for (let x = 0; x < tam; x++) {
                let inv;
                switch (m) {
                    case 0: inv = (x + y) % 2 === 0; break;
                    case 1: inv = y % 2 === 0; break;
                    case 2: inv = x % 3 === 0; break;
                    case 3: inv = (x + y) % 3 === 0; break;
                    case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
                    case 5: inv = x * y % 2 + x * y % 3 === 0; break;
                    case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
                    default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
                }
                if (!fun[y][x] && inv) mod[y][x] = !mod[y][x];
            }
        };
        const FINDER_A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], FINDER_B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
        const penLinha = (l) => {
            let p = 0, run = 1;
            for (let i = 1; i <= l.length; i++) {
                if (i < l.length && l[i] === l[i - 1]) run++;
                else { if (run >= 5) p += 3 + (run - 5); run = 1; }
            }
            for (let i = 0; i + 11 <= l.length; i++) {
                const s = l.slice(i, i + 11).map(Number);
                if (s.every((v, k) => v === FINDER_A[k]) || s.every((v, k) => v === FINDER_B[k])) p += 40;
            }
            return p;
        };
        const penalidade = () => {
            let p = 0, escuros = 0;
            for (let y = 0; y < tam; y++) {
                p += penLinha(mod[y]);
                p += penLinha(mod.map(r => r[y]));
                for (let x = 0; x < tam; x++) {
                    if (mod[y][x]) escuros++;
                    if (x + 1 < tam && y + 1 < tam && mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x] && mod[y][x] === mod[y + 1][x + 1]) p += 3;
                }
            }
            const total = tam * tam;
            p += (Math.ceil(Math.abs(escuros * 20 - total * 10) / total) - 1) * 10;
            return p;
        };
        let melhor = 0, menor = Infinity;
        for (let m = 0; m < 8; m++) {
            mascara(m); formato(m);
            const p = penalidade();
            if (p < menor) { menor = p; melhor = m; }
            mascara(m);
        }
        mascara(melhor); formato(melhor);
        return { tam, mod };
    }

    function qrSvg(texto, margem = 4) {
        const q = gerarQR(texto), n = q.tam + margem * 2;
        let d = "";
        for (let y = 0; y < q.tam; y++) for (let x = 0; x < q.tam; x++)
            if (q.mod[y][x]) d += "M" + (x + margem) + "," + (y + margem) + "h1v1h-1z";
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n + '" shape-rendering="crispEdges" role="img" aria-label="QR Code Pix">' +
            '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
    }


    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const brl = c => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const digitos = v => String(v || "").replace(/\D/g, "");

    const mascaraTel = v => {
        const d = digitos(v).slice(0, 11);
        if (d.length <= 2) return d ? "(" + d : "";
        if (d.length <= 6) return "(" + d.slice(0, 2) + ") " + d.slice(2);
        if (d.length <= 10) return "(" + d.slice(0, 2) + ") " + d.slice(2, 6) + "-" + d.slice(6);
        return "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + "-" + d.slice(7);
    };
    const mascaraCep = v => { const d = digitos(v).slice(0, 8); return d.length > 5 ? d.slice(0, 5) + "-" + d.slice(5) : d; };
    const mascaraCartao = v => digitos(v).slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 ");
    const mascaraValidade = v => { const d = digitos(v).slice(0, 4); return d.length > 2 ? d.slice(0, 2) + "/" + d.slice(2) : d; };

    function luhn(num) {
        let soma = 0, dobra = false;
        for (let i = num.length - 1; i >= 0; i--) {
            let n = +num[i];
            if (dobra) { n *= 2; if (n > 9) n -= 9; }
            soma += n; dobra = !dobra;
        }
        return num.length >= 13 && soma % 10 === 0;
    }
    function bandeira(num) {
        if (/^3[47]/.test(num)) return "Amex";
        if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(num)) return "Elo";
        if (/^(606282|3841)/.test(num)) return "Hipercard";
        if (/^4/.test(num)) return "Visa";
        if (/^(5[1-5]|2[2-7])/.test(num)) return "Mastercard";
        return "";
    }


    const estado = { itens: [], aoConcluir: null, pedidoId: "", montado: false, tokenCep: 0 };

    const CAMPOS = [
        ["email", v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()), "Digite um e-mail válido."],
        ["nome", v => v.trim().length >= 5 && v.trim().split(/\s+/).length >= 2, "Digite nome e sobrenome."],
        ["tel", v => [10, 11].includes(digitos(v).length), "Digite o telefone com DDD."],
        ["cep", v => digitos(v).length === 8, "Digite o CEP com 8 números."],
        ["rua", v => v.trim().length >= 3, "Digite o endereço."],
        ["numero", v => $("ck-semnum").checked || v.trim().length > 0, "Digite o número ou marque \"Sem número\"."],
        ["bairro", v => v.trim().length >= 2, "Digite o bairro."],
        ["cidade", v => v.trim().length >= 2, "Digite a cidade."],
        ["uf", v => /^[A-Za-z]{2}$/.test(v.trim()), "Use a sigla do estado (ex.: SP)."]
    ];

  
    const HTML = `
    <div id="og-checkout" class="ck-overlay" role="dialog" aria-modal="true" aria-label="Finalizar compra" hidden>
        <header class="ck-topo">
            <div class="logo">OG KARMA</div>
            <button type="button" class="ck-voltar" id="ck-voltar">← Voltar à loja</button>
        </header>
        <div class="ck-corpo">
            <main class="ck-principal">

                <form id="ck-form" novalidate autocomplete="on">
                    <h1 class="ck-titulo">Finalizar pedido</h1>

                    <section class="ck-bloco" id="ck-bloco-contato">
                        <h2>Contato</h2>
                        <div class="ck-campo"><label for="ck-email">E-mail</label>
                            <input id="ck-email" type="email" autocomplete="email" placeholder="seu@email.com"><span class="ck-erro"></span></div>
                    </section>

                    <section class="ck-bloco">
                        <h2>Endereço de entrega</h2>
                        <p class="ck-sub" id="ck-conta-info" hidden></p>
                        <div class="ck-campo"><label for="ck-nome">Nome completo</label>
                            <input id="ck-nome" type="text" autocomplete="name" placeholder="Nome e sobrenome"><span class="ck-erro"></span></div>
                        <div class="ck-campo"><label for="ck-tel">Telefone / WhatsApp</label>
                            <input id="ck-tel" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="(11) 90000-0000"><span class="ck-erro"></span></div>
                        <div class="ck-campo"><label for="ck-cep">CEP</label>
                            <input id="ck-cep" type="text" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000">
                            <span class="ck-dica" id="ck-cep-status"></span><span class="ck-erro"></span></div>
                        <div class="ck-campo"><label for="ck-rua">Endereço (rua, avenida...)</label>
                            <input id="ck-rua" type="text" autocomplete="address-line1" placeholder="Rua, avenida"><span class="ck-erro"></span></div>
                        <div class="ck-linha">
                            <div class="ck-campo"><label for="ck-numero">Número</label>
                                <input id="ck-numero" type="text" inputmode="numeric" placeholder="123">
                                <label class="ck-check"><input type="checkbox" id="ck-semnum"> Sem número</label><span class="ck-erro"></span></div>
                            <div class="ck-campo"><label for="ck-complemento">Complemento (opcional)</label>
                                <input id="ck-complemento" type="text" autocomplete="address-line2" placeholder="Apto, bloco, referência"><span class="ck-erro"></span></div>
                        </div>
                        <div class="ck-linha ck-linha-3">
                            <div class="ck-campo"><label for="ck-bairro">Bairro</label>
                                <input id="ck-bairro" type="text" placeholder="Bairro"><span class="ck-erro"></span></div>
                            <div class="ck-campo"><label for="ck-cidade">Cidade</label>
                                <input id="ck-cidade" type="text" autocomplete="address-level2" placeholder="Cidade"><span class="ck-erro"></span></div>
                            <div class="ck-campo ck-campo-uf"><label for="ck-uf">UF</label>
                                <input id="ck-uf" type="text" maxlength="2" autocomplete="address-level1" placeholder="SP"><span class="ck-erro"></span></div>
                        </div>
                    </section>

                    <section class="ck-bloco">
                        <h2>Entrega</h2>
                        <div id="ck-entregas"></div>
                    </section>

                    <section class="ck-bloco">
                        <h2>Forma de pagamento</h2>
                        <label class="ck-opcao"><input type="radio" name="ck-pgto" value="pix" checked>
                            <span><strong>Pix</strong><small id="ck-dica-pix"></small></span></label>
                        <label class="ck-opcao"><input type="radio" name="ck-pgto" value="credito">
                            <span><strong>Cartão de crédito</strong><small id="ck-dica-credito"></small></span></label>
                        <label class="ck-opcao"><input type="radio" name="ck-pgto" value="debito">
                            <span><strong>Cartão de débito</strong><small>À vista</small></span></label>
                    </section>

                    <div class="ck-msg" id="ck-msg" role="alert" hidden></div>
                    <button type="submit" class="ck-btn" id="ck-continuar">Continuar para pagamento</button>
                </form>

                <div id="ck-pix" hidden>
                    <h1 class="ck-titulo">Pague com Pix</h1>
                    <p class="ck-sub">Escaneie o QR Code no app do seu banco ou use o Pix copia e cola.</p>
                    <div class="ck-pix-grid">
                        <div class="ck-qr" id="ck-qr"></div>
                        <div class="ck-pix-info">
                            <div class="ck-pix-valor"><span>Valor a pagar</span><strong id="ck-pix-valor"></strong></div>
                            <label for="ck-pix-codigo" class="ck-rotulo">Pix copia e cola</label>
                            <div class="ck-copia">
                                <input id="ck-pix-codigo" type="text" readonly>
                                <button type="button" class="ck-btn-sec" id="ck-copiar">Copiar</button>
                            </div>
                            <ol class="ck-passos">
                                <li>Abra o app do seu banco e escolha pagar com Pix.</li>
                                <li>Escaneie o QR Code ou cole o código copiado.</li>
                                <li>Confira o valor e o nome <strong>OG KARMA</strong> e confirme.</li>
                                <li>Depois de pagar, toque no botão abaixo para enviar o comprovante no WhatsApp.</li>
                            </ol>
                        </div>
                    </div>
                    <button type="button" class="ck-btn" id="ck-paguei">Já paguei, enviar comprovante</button>
                    <button type="button" class="ck-link" id="ck-pix-voltar">← Alterar dados ou forma de pagamento</button>
                </div>

                <div id="ck-ok" hidden>
                    <h1 class="ck-titulo" id="ck-ok-titulo">Falta só o comprovante</h1>
                    <p class="ck-sub" id="ck-ok-texto"></p>
                    <a class="ck-btn ck-btn-link" id="ck-ok-whats" target="_blank" rel="noopener">Abrir WhatsApp</a>
                    <button type="button" class="ck-link" id="ck-fim">Voltar à loja</button>
                </div>
            </main>

            <aside class="ck-resumo" id="ck-resumo" aria-label="Resumo do pedido"></aside>
        </div>
    </div>

    <div id="ck-cartao" class="ck-modal" hidden>
        <div class="ck-modal-card" role="dialog" aria-modal="true" aria-labelledby="ck-cartao-titulo">
            <button type="button" class="ck-x" id="ck-cartao-x" aria-label="Fechar">&times;</button>
            <h2 id="ck-cartao-titulo">Cartão de crédito</h2>
            <p class="ck-sub" id="ck-cartao-total"></p>
            <div class="ck-aviso" id="ck-cartao-aviso" hidden>O pagamento por cartão ainda está sendo ativado nesta loja. Para concluir agora, pague com Pix.</div>
            <form id="ck-form-cartao" novalidate autocomplete="on">
                <div class="ck-campo"><label for="ck-cc-num">Número do cartão</label>
                    <div class="ck-cc-wrap"><input id="ck-cc-num" type="text" inputmode="numeric" autocomplete="cc-number" placeholder="0000 0000 0000 0000"><span class="ck-bandeira" id="ck-bandeira"></span></div></div>
                <div class="ck-campo"><label for="ck-cc-nome">Nome impresso no cartão</label>
                    <input id="ck-cc-nome" type="text" autocomplete="cc-name" placeholder="Como está no cartão"></div>
                <div class="ck-linha">
                    <div class="ck-campo"><label for="ck-cc-val">Vencimento (MM/AA)</label>
                        <input id="ck-cc-val" type="text" inputmode="numeric" autocomplete="cc-exp" placeholder="MM/AA"></div>
                    <div class="ck-campo"><label for="ck-cc-cvv">CVV</label>
                        <input id="ck-cc-cvv" type="password" inputmode="numeric" autocomplete="cc-csc" maxlength="4" placeholder="123"></div>
                </div>
                <div class="ck-campo" id="ck-parcelas-campo"><label for="ck-parcelas">Parcelas</label>
                    <select id="ck-parcelas"></select></div>
                <div class="ck-msg" id="ck-cartao-msg" role="alert" hidden></div>
                <button type="submit" class="ck-btn" id="ck-pagar-cartao">Pagar</button>
                <button type="button" class="ck-link" id="ck-cartao-pix" hidden>Pagar com Pix</button>
                <button type="button" class="ck-link" id="ck-cartao-cancelar">Cancelar</button>
            </form>
        </div>
    </div>`;

  
    const metodoAtual = () => (document.querySelector('input[name="ck-pgto"]:checked') || {}).value || "pix";
    const entregaAtual = () => {
        const sel = document.querySelector('input[name="ck-entrega"]:checked');
        return CONFIG.entregas.find(e => e.id === (sel && sel.value)) || CONFIG.entregas[0];
    };

    function calcular() {
        const sub = estado.itens.reduce((s, i) => s + Math.round(i.preco * 100), 0);
        const desc = metodoAtual() === "pix" ? Math.round(sub * CONFIG.descontoPix) : 0;
        const ent = entregaAtual();
        const freteDefinido = ent && typeof ent.valor === "number";
        const frete = freteDefinido ? Math.round(ent.valor * 100) : 0;
        return { sub, desc, frete, freteDefinido, total: sub - desc + frete };
    }

    function agrupar() {
        const mapa = new Map();
        estado.itens.forEach(i => {
            const chave = i.nome + "|" + (i.tamanho || "");
            const g = mapa.get(chave) || { nome: i.nome, tamanho: i.tamanho, preco: i.preco, qtd: 0 };
            g.qtd++; mapa.set(chave, g);
        });
        return Array.from(mapa.values());
    }

    function renderResumo() {
        const c = calcular();
        $("ck-resumo").innerHTML =
            "<h2>Seu pedido</h2><ul class=\"ck-itens\">" +
            agrupar().map(g => "<li><span class=\"ck-item-nome\">" + esc(g.nome) +
                "<small>" + (g.tamanho ? "Tam. " + esc(String(g.tamanho).toUpperCase()) + " · " : "") + "Qtd. " + g.qtd + "</small></span>" +
                "<span>" + brl(Math.round(g.preco * 100) * g.qtd) + "</span></li>").join("") +
            "</ul><dl class=\"ck-totais\">" +
            "<div><dt>Subtotal</dt><dd>" + brl(c.sub) + "</dd></div>" +
            (c.desc ? "<div class=\"ck-desc\"><dt>Desconto Pix (" + Math.round(CONFIG.descontoPix * 100) + "%)</dt><dd>- " + brl(c.desc) + "</dd></div>" : "") +
            "<div><dt>Frete</dt><dd>" + (c.freteDefinido ? brl(c.frete) : "A combinar") + "</dd></div>" +
            "<div class=\"ck-total\"><dt>Total</dt><dd>" + brl(c.total) + "</dd></div></dl>";
    }

    function renderEntregas() {
        $("ck-entregas").innerHTML = CONFIG.entregas.map((e, i) =>
            "<label class=\"ck-opcao\"><input type=\"radio\" name=\"ck-entrega\" value=\"" + esc(e.id) + "\"" + (i === 0 ? " checked" : "") + ">" +
            "<span><strong>" + esc(e.nome) + "</strong><small>" + esc(e.detalhe || "") + "</small></span>" +
            "<span class=\"ck-opcao-preco\">" + (typeof e.valor === "number" ? brl(Math.round(e.valor * 100)) : "A combinar") + "</span></label>").join("");
        $("ck-dica-pix").textContent = Math.round(CONFIG.descontoPix * 100) + "% de desconto · QR Code na hora";
        $("ck-dica-credito").textContent = CONFIG.parcelasMax > 1 ? "Até " + CONFIG.parcelasMax + "x sem juros" : "À vista";
    }

    function msg(id, texto) {
        const el = $(id);
        el.textContent = texto || "";
        el.hidden = !texto;
    }

    function validarForm() {
        let primeiro = null;
        CAMPOS.forEach(([id, ok, erro]) => {
            const input = $("ck-" + id), campo = input.closest(".ck-campo"), span = campo.querySelector(".ck-erro");
            const bom = ok(input.value);
            input.classList.toggle("invalido", !bom);
            span.textContent = bom ? "" : erro;
            if (!bom && !primeiro) primeiro = input;
        });
        if (primeiro) {
            msg("ck-msg", "Confira os campos destacados.");
            primeiro.scrollIntoView({ block: "center", behavior: "smooth" });
            primeiro.focus({ preventScroll: true });
            return false;
        }
        msg("ck-msg", "");
        return true;
    }

    function dadosCliente() {
        const v = id => $("ck-" + id).value.trim();
        return {
            email: v("email"), nome: v("nome"), tel: v("tel"), cep: v("cep"), rua: v("rua"),
            numero: $("ck-semnum").checked ? "s/n" : v("numero"), complemento: v("complemento"),
            bairro: v("bairro"), cidade: v("cidade"), uf: v("uf").toUpperCase()
        };
    }

    function resumoTexto(pagamento) {
        const c = calcular(), d = dadosCliente();
        const linhas = [
            "Olá! Fiz um pedido na OG KARMA.", "Pedido: " + estado.pedidoId, "", "Itens:",
            ...agrupar().map(g => "• " + g.nome + (g.tamanho ? " (" + String(g.tamanho).toUpperCase() + ")" : "") + " x" + g.qtd + " — " + brl(Math.round(g.preco * 100) * g.qtd)),
            "", "Subtotal: " + brl(c.sub)
        ];
        if (c.desc) linhas.push("Desconto Pix: - " + brl(c.desc));
        linhas.push("Frete: " + (c.freteDefinido ? brl(c.frete) : "a combinar"), "Total: " + brl(c.total), "", "Pagamento: " + pagamento, "",
            "Entrega para: " + d.nome, "Telefone: " + d.tel, "E-mail: " + d.email,
            d.rua + ", " + d.numero + (d.complemento ? " - " + d.complemento : ""),
            d.bairro + " - " + d.cidade + "/" + d.uf + " - CEP " + d.cep);
        return linhas.join("\n");
    }

    function mostrar(qual) {
        ["ck-form", "ck-pix", "ck-ok"].forEach(id => { $(id).hidden = id !== qual; });
        const pagina = $("og-checkout"); pagina.scrollTop = 0;
        $("ck-resumo").hidden = qual === "ck-ok";
    }

    function mostrarPix() {
        const c = calcular();
        if (!estado.pedidoId) estado.pedidoId = "OGK" + Date.now().toString(36).toUpperCase().slice(-6);
        const codigo = montarPix({
            chave: CONFIG.chavePix, nome: CONFIG.nomeRecebedor, cidade: CONFIG.cidadeRecebedor,
            valor: c.total / 100, txid: estado.pedidoId
        });
        $("ck-pix-codigo").value = codigo;
        $("ck-pix-valor").textContent = brl(c.total);
        try { $("ck-qr").innerHTML = qrSvg(codigo); }
        catch (e) { $("ck-qr").innerHTML = "<p class=\"ck-sub\">Não foi possível gerar o QR Code. Use o código copia e cola.</p>"; }
        mostrar("ck-pix");
    }

    function copiar() {
        const campo = $("ck-pix-codigo"), btn = $("ck-copiar");
        const feito = () => { btn.textContent = "Copiado!"; setTimeout(() => { btn.textContent = "Copiar"; }, 2000); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(campo.value).then(feito, () => { campo.select(); document.execCommand("copy"); feito(); });
        else { campo.select(); document.execCommand("copy"); feito(); }
    }

    function linkWhats(texto) { return "https://wa.me/" + CONFIG.whatsapp + "?text=" + encodeURIComponent(texto); }

    function concluir() { if (typeof estado.aoConcluir === "function") estado.aoConcluir(); }

    function jaPaguei() {
        const url = linkWhats(resumoTexto("Pix (comprovante em anexo)"));
        $("ck-ok-titulo").textContent = "Falta só o comprovante";
        $("ck-ok-texto").textContent = "Seu pedido " + estado.pedidoId + " foi gerado. Envie o comprovante do Pix pelo WhatsApp para a loja confirmar o pagamento e preparar o envio.";
        $("ck-ok-whats").href = url;
        $("ck-ok-whats").hidden = false;
        window.open(url, "_blank", "noopener");
        concluir();
        mostrar("ck-ok");
    }

   
    function abrirCartao(tipo) {
        const c = calcular();
        $("ck-cartao-titulo").textContent = tipo === "credito" ? "Cartão de crédito" : "Cartão de débito";
        $("ck-cartao-total").textContent = "Total: " + brl(c.total);
        $("ck-pagar-cartao").textContent = "Pagar " + brl(c.total);
        $("ck-parcelas-campo").hidden = tipo !== "credito";
        const sel = $("ck-parcelas"); sel.innerHTML = "";
        for (let n = 1; n <= (tipo === "credito" ? Math.max(1, CONFIG.parcelasMax) : 1); n++) {
            const o = document.createElement("option"); o.value = n;
            o.textContent = n === 1 ? "À vista · " + brl(c.total) : n + "x de " + brl(Math.ceil(c.total / n)) + " sem juros";
            sel.appendChild(o);
        }
        const semGateway = typeof CONFIG.processarCartao !== "function";
        $("ck-cartao-aviso").hidden = !semGateway;
        $("ck-cartao-pix").hidden = true;
        msg("ck-cartao-msg", "");
        $("ck-form-cartao").dataset.tipo = tipo;
        $("ck-cartao").hidden = false;
        $("ck-cc-num").focus();
    }

    function limparCartao() {
        ["ck-cc-num", "ck-cc-nome", "ck-cc-val", "ck-cc-cvv"].forEach(id => { $(id).value = ""; $(id).classList.remove("invalido"); });
        $("ck-bandeira").textContent = "";
    }
    function fecharCartao() { $("ck-cartao").hidden = true; limparCartao(); }

    async function enviarCartao(e) {
        e.preventDefault();
        const tipo = $("ck-form-cartao").dataset.tipo;
        const num = digitos($("ck-cc-num").value), val = $("ck-cc-val").value, cvv = digitos($("ck-cc-cvv").value);
        const nome = $("ck-cc-nome").value.trim();
        const mm = +val.slice(0, 2), aa = 2000 + +val.slice(3, 5), agora = new Date();
        const checks = [
            ["ck-cc-num", luhn(num), "Número de cartão inválido."],
            ["ck-cc-nome", nome.length >= 3, "Digite o nome impresso no cartão."],
            ["ck-cc-val", /^\d{2}\/\d{2}$/.test(val) && mm >= 1 && mm <= 12 && (aa > agora.getFullYear() || (aa === agora.getFullYear() && mm >= agora.getMonth() + 1)), "Vencimento inválido ou cartão vencido."],
            ["ck-cc-cvv", cvv.length === (bandeira(num) === "Amex" ? 4 : 3), "CVV inválido."]
        ];
        let erro = "";
        checks.forEach(([id, ok, texto]) => { $(id).classList.toggle("invalido", !ok); if (!ok && !erro) erro = texto; });
        if (erro) { msg("ck-cartao-msg", erro); return; }

        if (typeof CONFIG.processarCartao !== "function") {
            // Sem gateway: nada é enviado nem guardado.
            limparCartao();
            msg("ck-cartao-msg", "O pagamento por cartão ainda não está ativo nesta loja. Nenhum dado foi enviado nem guardado. Escolha o Pix para concluir.");
            $("ck-cartao-pix").hidden = false;
            return;
        }
        const btn = $("ck-pagar-cartao"), rotulo = btn.textContent;
        btn.disabled = true; btn.textContent = "Processando...";
        msg("ck-cartao-msg", "");
        const dadosCartao = { tipo, numero: num, nome, validade: val, cvv, parcelas: +$("ck-parcelas").value };
        try {
            const r = await CONFIG.processarCartao(dadosCartao, { id: estado.pedidoId, cliente: dadosCliente(), total: calcular().total / 100, itens: estado.itens });
            limparCartao();
            if (r && r.ok) {
                $("ck-cartao").hidden = true;
                $("ck-ok-titulo").textContent = "Pagamento aprovado";
                $("ck-ok-texto").textContent = "Seu pedido " + estado.pedidoId + " foi recebido. Se quiser, envie uma mensagem para a loja com os detalhes.";
                $("ck-ok-whats").href = linkWhats(resumoTexto(tipo === "credito" ? "Cartão de crédito (aprovado)" : "Cartão de débito (aprovado)"));
                concluir();
                mostrar("ck-ok");
            } else {
                msg("ck-cartao-msg", (r && r.erro) || "Pagamento recusado. Confira os dados ou use outro cartão.");
            }
        } catch (err) {
            limparCartao();
            msg("ck-cartao-msg", "Não foi possível processar o pagamento. Tente novamente.");
        } finally { btn.disabled = false; btn.textContent = rotulo; }
    }

    /* ---------- CEP ---------- */
    function buscarCep() {
        const d = digitos($("ck-cep").value), status = $("ck-cep-status");
        if (d.length !== 8) { status.textContent = ""; return; }
        const token = ++estado.tokenCep;
        status.textContent = "Buscando endereço...";
        fetch("https://viacep.com.br/ws/" + d + "/json/").then(r => r.json()).then(j => {
            if (token !== estado.tokenCep) return;
            if (j.erro) { status.textContent = "CEP não encontrado. Preencha o endereço manualmente."; return; }
            $("ck-rua").value = j.logradouro || $("ck-rua").value;
            $("ck-bairro").value = j.bairro || $("ck-bairro").value;
            $("ck-cidade").value = j.localidade || $("ck-cidade").value;
            $("ck-uf").value = j.uf || $("ck-uf").value;
            ["ck-rua", "ck-bairro", "ck-cidade", "ck-uf"].forEach(id => $(id).classList.remove("invalido"));
            status.textContent = "Endereço encontrado. Confira e informe o número.";
            if (!$("ck-semnum").checked) $("ck-numero").focus();
        }).catch(() => { if (token === estado.tokenCep) status.textContent = "Não foi possível buscar o CEP. Preencha o endereço manualmente."; });
    }

    /* ---------- montagem / abrir / fechar ---------- */
    function aoTeclar(e) {
        if (e.key !== "Escape") return;
        if (!$("ck-cartao").hidden) fecharCartao(); else fechar();
    }

    function montar() {
        if (estado.montado) return;
        const raiz = document.createElement("div");
        raiz.innerHTML = HTML;
        while (raiz.firstChild) document.body.appendChild(raiz.firstChild);
        renderEntregas();

        $("ck-tel").addEventListener("input", e => { e.target.value = mascaraTel(e.target.value); });
        $("ck-cep").addEventListener("input", e => { e.target.value = mascaraCep(e.target.value); buscarCep(); });
        $("ck-uf").addEventListener("input", e => { e.target.value = e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase(); });
        $("ck-semnum").addEventListener("change", e => { $("ck-numero").disabled = e.target.checked; if (e.target.checked) { $("ck-numero").value = ""; } });
        $("ck-form").addEventListener("input", e => {
            e.target.classList.remove("invalido");
            const campo = e.target.closest(".ck-campo"); if (campo) { const s = campo.querySelector(".ck-erro"); if (s) s.textContent = ""; }
        });
        $("ck-form").addEventListener("change", e => { if (e.target.name === "ck-pgto" || e.target.name === "ck-entrega") renderResumo(); });
        $("ck-form").addEventListener("submit", e => {
            e.preventDefault();
            if (!validarForm()) return;
            if (!estado.pedidoId) estado.pedidoId = "OGK" + Date.now().toString(36).toUpperCase().slice(-6);
            const m = metodoAtual();
            if (m === "pix") mostrarPix(); else abrirCartao(m);
        });
        $("ck-copiar").addEventListener("click", copiar);
        $("ck-paguei").addEventListener("click", jaPaguei);
        $("ck-pix-voltar").addEventListener("click", () => mostrar("ck-form"));
        $("ck-voltar").addEventListener("click", fechar);
        $("ck-fim").addEventListener("click", fechar);

        $("ck-cc-num").addEventListener("input", e => { e.target.value = mascaraCartao(e.target.value); $("ck-bandeira").textContent = bandeira(digitos(e.target.value)); e.target.classList.remove("invalido"); });
        $("ck-cc-val").addEventListener("input", e => { e.target.value = mascaraValidade(e.target.value); e.target.classList.remove("invalido"); });
        $("ck-cc-cvv").addEventListener("input", e => { e.target.value = digitos(e.target.value); e.target.classList.remove("invalido"); });
        $("ck-cc-nome").addEventListener("input", e => e.target.classList.remove("invalido"));
        $("ck-form-cartao").addEventListener("submit", enviarCartao);
        $("ck-cartao-cancelar").addEventListener("click", fecharCartao);
        $("ck-cartao-x").addEventListener("click", fecharCartao);
        $("ck-cartao-pix").addEventListener("click", () => {
            fecharCartao();
            document.querySelector('input[name="ck-pgto"][value="pix"]').checked = true;
            renderResumo(); mostrarPix();
        });
        $("ck-cartao").addEventListener("click", e => { if (e.target === $("ck-cartao")) fecharCartao(); });
        estado.montado = true;
    }

    function preencherDaConta() {
        // Mostra/esconde os campos de contato conforme a pessoa estar logada.
        // Só esconde o campo se o dado da conta for válido; senão pede só o que falta.
        const validar = id => CAMPOS.find(c => c[0] === id)[1];
        const esconder = (id, esconde) => {
            const campo = $("ck-" + id).closest(".ck-campo");
            if (campo) campo.hidden = esconde;
        };
        let s = null;
        try { s = typeof OGAuth !== "undefined" && OGAuth.sessao && OGAuth.sessao(); } catch (e) { s = null; }

        const dados = {
            email: s && s.email ? s.email : "",
            nome: s && s.nome ? s.nome : "",
            tel: s && s.tel ? mascaraTel(s.tel) : ""
        };
        const ocultos = [];
        ["email", "nome", "tel"].forEach(id => {
            const ok = !!s && dados[id] && validar(id)(dados[id]);
            if (ok) $("ck-" + id).value = dados[id];
            esconder(id, ok);
            if (ok) ocultos.push(id);
        });

        $("ck-bloco-contato").hidden = ocultos.includes("email");
        const info = $("ck-conta-info");
        if (ocultos.length) {
            info.textContent = "Comprando como " + (dados.nome || dados.email) + " (" + (dados.email || "sua conta") + ").";
            info.hidden = false;
        } else {
            info.hidden = true;
        }
    }

    function abrir(itens, aoConcluir) {
        montar();
        estado.itens = (itens || []).map(i => ({ nome: i.nome, preco: Number(i.preco) || 0, tamanho: i.tamanho }));
        estado.aoConcluir = aoConcluir;
        estado.pedidoId = "";
        if (!estado.itens.length) return;
        preencherDaConta();
        msg("ck-msg", "");
        renderResumo();
        mostrar("ck-form");
        $("og-checkout").hidden = false;
        document.body.style.overflow = "hidden";
        document.addEventListener("keydown", aoTeclar);
        const vazio = CAMPOS.map(c => $("ck-" + c[0])).find(i => !i.value);
        if (vazio) vazio.focus({ preventScroll: true });
    }

    function fechar() {
        if (!estado.montado) return;
        fecharCartao();
        $("og-checkout").hidden = true;
        document.body.style.overflow = "";
        document.removeEventListener("keydown", aoTeclar);
    }

    return { abrir, fechar, config: CONFIG, _teste: { gerarQR, montarPix, crc16, qrSvg, luhn } };
})();

if (typeof module !== "undefined") module.exports = OGCheckout;