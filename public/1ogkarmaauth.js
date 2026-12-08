/* OG KARMA - autenticação com Supabase
   Carrega o SDK sozinho, então basta incluir este arquivo nas páginas. */
const OGAuth = (() => {
    const SUPABASE_URL = "https://pqewmpymbzjmagqnvbtl.supabase.co";
    const SUPABASE_KEY = "sb_publishable_9_IYbrZ1NUL1-7u5y1DxZw_20JkSzdw"; // chave pública (segura no front-end)
    const SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
    const CHAVE_LEMBRAR = "ogk_lembrar";
    const CHAVE_SB = "sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token";


    const lembrar = () => localStorage.getItem(CHAVE_LEMBRAR) !== "0";
    const armazenamento = {
        getItem: k => sessionStorage.getItem(k) ?? localStorage.getItem(k),
        setItem: (k, v) => {
            sessionStorage.removeItem(k); localStorage.removeItem(k);
            (lembrar() ? localStorage : sessionStorage).setItem(k, v);
        },
        removeItem: k => { sessionStorage.removeItem(k); localStorage.removeItem(k); }
    };

    let client = null;
    const ouvintes = [];

    function carregarSDK() {
        return new Promise((ok, falha) => {
            if (window.supabase) return ok();
            const s = document.createElement("script");
            s.src = SDK_URL;
            s.onload = ok;
            s.onerror = () => falha(new Error("Não foi possível carregar o Supabase."));
            document.head.appendChild(s);
        });
    }

    const pronto = carregarSDK().then(() => {
        client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
            auth: { storage: armazenamento, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        });
        client.auth.onAuthStateChange((evento, session) => {
            atualizarCabecalho();
            ouvintes.forEach(fn => fn(evento, session));
        });
        atualizarCabecalho();
    }).catch(e => console.error(e));

    function traduzir(err) {
        const m = (err && err.message || "").toLowerCase();
        if (m.includes("invalid login")) return "E-mail ou senha incorretos.";
        if (m.includes("already registered") || m.includes("already been registered")) return "Este e-mail já está cadastrado. Tente entrar.";
        if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
        if (m.includes("rate limit") || m.includes("too many") || m.includes("security purposes")) return "Muitas tentativas. Aguarde um pouco e tente de novo.";
        if (m.includes("at least") && m.includes("characters")) return "A senha precisa ter pelo menos 6 caracteres.";
        if (m.includes("same password") || m.includes("different from the old")) return "A nova senha precisa ser diferente da atual.";
        if (m.includes("password")) return "Senha inválida. Use pelo menos 6 caracteres.";
        if (m.includes("failed to fetch") || m.includes("network")) return "Sem conexão com o servidor. Verifique sua internet.";
        return "Algo deu errado. Tente novamente.";
    }

    function dadosDe(user) {
        if (!user) return null;
        const meta = user.user_metadata || {};
        return { id: user.id, nome: meta.nome || (user.email || "").split("@")[0], email: user.email, tel: meta.tel || "" };
    }

  
    function sessao() {
        try {
            const bruto = armazenamento.getItem(CHAVE_SB);
            if (!bruto) return null;
            const s = JSON.parse(bruto);
            if (s.expires_at && s.expires_at * 1000 < Date.now() - 7 * 24 * 3600 * 1000) return null;
            return dadosDe(s.user);
        } catch { return null; }
    }


    async function usuario() {
        await pronto;
        if (!client) return null;
        const { data } = await client.auth.getSession();
        return dadosDe(data.session && data.session.user);
    }

    async function cadastrar({ nome, email, tel, senha }) {
        await pronto;
        if (!client) return { ok: false, erro: "Servidor indisponível. Tente mais tarde." };
        localStorage.setItem(CHAVE_LEMBRAR, "1");
        const { data, error } = await client.auth.signUp({
            email: email.trim().toLowerCase(),
            password: senha,
            options: { data: { nome, tel }, emailRedirectTo: location.origin + "/1ogkarmalogin.html" }
        });
        if (error) return { ok: false, erro: traduzir(error) };

        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0)
            return { ok: false, erro: "Este e-mail já está cadastrado. Tente entrar." };
        if (!data.session) return { ok: true, confirmar: true };
        return { ok: true };
    }

    async function entrar(email, senha, manter) {
        await pronto;
        if (!client) return { ok: false, erro: "Servidor indisponível. Tente mais tarde." };
        localStorage.setItem(CHAVE_LEMBRAR, manter ? "1" : "0");
        const { error } = await client.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: senha });
        if (error) return { ok: false, erro: traduzir(error) };
        return { ok: true };
    }

    async function sair() {
        await pronto;
        if (client) await client.auth.signOut();
        atualizarCabecalho();
    }

    async function recuperarSenha(email) {
        await pronto;
        if (!client) return { ok: false, erro: "Servidor indisponível. Tente mais tarde." };
        const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
            redirectTo: location.origin + "/1ogkarmalogin.html"
        });
        if (error) return { ok: false, erro: traduzir(error) };
        return { ok: true };
    }

    async function novaSenha(senha) {
        await pronto;
        if (!client) return { ok: false, erro: "Servidor indisponível. Tente mais tarde." };
        const { error } = await client.auth.updateUser({ password: senha });
        if (error) return { ok: false, erro: traduzir(error) };
        return { ok: true };
    }

    async function atualizarPerfil({ nome, tel }) {
        await pronto;
        if (!client) return { ok: false, erro: "Servidor indisponível. Tente mais tarde." };
        const { error } = await client.auth.updateUser({ data: { nome, tel } });
        if (error) return { ok: false, erro: traduzir(error) };
        return { ok: true };
    }

    function aoMudar(fn) { ouvintes.push(fn); }

    function atualizarCabecalho() {
        const link = document.getElementById("menu-conta");
        if (!link) return;
        const s = sessao();
        link.textContent = s ? "👤 Olá, " + s.nome.split(" ")[0] : "👤 Entrar / Cadastre-se";
    }

    document.addEventListener("DOMContentLoaded", atualizarCabecalho);
    return { pronto, cadastrar, entrar, sair, sessao, usuario, recuperarSenha, novaSenha, atualizarPerfil, aoMudar, atualizarCabecalho };
})();
