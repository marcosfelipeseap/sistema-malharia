const registrosService = require('../services/registros.service');
const processosService = require('../services/processos.service');
const malhariasService = require('../services/malharias.service');
const itensService = require('../services/itens.service');

function validarHorarioBrasilia(dataEnviada) {
    const dataAtualBr = new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" });
    const dataHoraObj = new Date(dataAtualBr);
    
    const getBrDateString = (ms) => {
        const obj = new Date(ms);
        const ano = obj.getFullYear();
        const mes = String(obj.getMonth() + 1).padStart(2, '0');
        const dia = String(obj.getDate()).padStart(2, '0');
        return `${ano}-${mes}-${dia}`;
    };
    
    const hojeMs = dataHoraObj.getTime();
    const hojeBr = getBrDateString(hojeMs);
    const ontemBr = getBrDateString(hojeMs - (24 * 60 * 60 * 1000));
    
    const horaAtual = dataHoraObj.getHours();
    const diaSemanaHoje = dataHoraObj.getDay(); 

    if (dataEnviada === hojeBr) {
        return true;
    } 
    else if (dataEnviada === ontemBr && horaAtual < 12) {
        return true;
    }
    
    if (diaSemanaHoje === 1 && horaAtual < 12) {
        const sextaBr = getBrDateString(hojeMs - (3 * 24 * 60 * 60 * 1000));
        const sabadoBr = getBrDateString(hojeMs - (2 * 24 * 60 * 60 * 1000));
        
        if (dataEnviada === sextaBr || dataEnviada === sabadoBr) {
            return true;
        }
    }
    
    return false;
}

function removerDuplicatas(array) {
    if (!Array.isArray(array)) return array;
    const map = new Map();
    array.forEach(item => {
        if (item && item.id) map.set(item.id, item);
    });
    return Array.from(map.values());
}

// Nova função: Garante apenas 1 registo por data e malharia (ignora cliques duplos guardados no banco)
function removerRegistrosDuplicadosDoMesmoDia(array) {
    if (!Array.isArray(array)) return array;
    const map = new Map();
    array.forEach(reg => {
        if (reg && reg.data_registro && reg.malharia_id) {
            const chave = `${reg.data_registro}_${reg.malharia_id}`;
            // Como a query retorna o mais recente primeiro, mantemos só o primeiro que entrar no Map
            if (!map.has(chave)) {
                map.set(chave, reg);
            }
        }
    });
    return Array.from(map.values());
}

exports.index = async (req, res) => {
    if (req.user.nivel < 3) return res.redirect('/registros/painel');

    try {
        const dataBusca = req.query.data || new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).split(',')[0].split('/').reverse().join('-');
        
        let registros = await registrosService.getRegistrosByData(dataBusca);
        // Trazemos todas as malharias para cruzar quem enviou ou faltou enviar
        let todasMalharias = removerDuplicatas(await malhariasService.getAllMalharias());
        
        // NOVIDADE: Apenas cobramos relatórios de malharias ATIVAS. 
        // Filtramos "todasMalharias" para exibir em "Faltam Registrar" apenas as que estão com status ativo (true ou undefined).
        let malhariasCobrar = todasMalharias.filter(m => m.ativo !== false);

        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            malhariasCobrar = malhariasCobrar.filter(m => permitidas.includes(m.id));
            registros = registros.filter(r => permitidas.includes(r.malharia_id));
        }

        // Blindagem contra registros duplicados no mesmo dia
        registros = removerRegistrosDuplicadosDoMesmoDia(registros);

        const totalMalharias = malhariasCobrar.length;
        const malhariasComRegistroIds = registros.map(r => r.malharia_id);
        const malhariasPendentes = malhariasCobrar.filter(m => !malhariasComRegistroIds.includes(m.id));

        const resumoGeral = await registrosService.getResumoRegistros();
        const primeiraData = resumoGeral.length > 0 ? resumoGeral[0].data_registro : new Date().toISOString().split('T')[0];

        const feriados = await registrosService.getFeriados();

        res.render('registros/index', { 
            title: 'Controle Diário de Produção', 
            registros,
            todasMalharias: malhariasCobrar, // Exporta só as ativas para renderizar os "pendentes"
            feriados,       
            feriadosJSON: JSON.stringify(feriados), 
            malhariasPendentes,
            dataBusca,
            resumoGeralJSON: JSON.stringify(resumoGeral),
            totalMalharias,
            primeiraData
        });
    } catch (error) {
        console.error(error);
        res.redirect('/');
    }
};

exports.create = async (req, res) => {
    try {
        const processos = removerDuplicatas(await processosService.getAllProcessos());
        let malharias = removerDuplicatas(await malhariasService.getAllMalharias());
        
        // Na hora de criar, também listamos apenas as malharias ativas no select
        malharias = malharias.filter(m => m.ativo !== false);

        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            malharias = malharias.filter(m => permitidas.includes(m.id));
        }

        const justificativas = await registrosService.getTiposJustificativa();
        const todosItens = removerDuplicatas(await itensService.getAllItens()); 
        
        res.render('registros/create', { 
            title: 'Novo Apontamento', processos, malharias, justificativas, todosItensJSON: JSON.stringify(todosItens) 
        });
    } catch (error) {
        res.redirect('/registros');
    }
};

exports.painelDiario = async (req, res) => {
    if (req.user.nivel >= 3) return res.redirect('/registros');

    try {
        const brTime = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).split(',')[0];
        const dataHoje = brTime.split('/').reverse().join('-');
        
        let registrosHoje = await registrosService.getRegistrosByData(dataHoje);
        let todasMalharias = removerDuplicatas(await malhariasService.getAllMalharias());

        // Somente cobramos relatórios de malharias ATIVAS.
        let malhariasCobrar = todasMalharias.filter(m => m.ativo !== false);

        const permitidas = req.user.malharias_permitidas || [];
        let minhasMalharias = malhariasCobrar;
        if (req.user.cargo === 'monitor') {
            minhasMalharias = malhariasCobrar.filter(m => permitidas.includes(m.id));
        }

        let meusRegistros = registrosHoje.filter(r => minhasMalharias.map(m => m.id).includes(r.malharia_id));
        
        // Blindagem contra registros duplicados no mesmo dia
        meusRegistros = removerRegistrosDuplicadosDoMesmoDia(meusRegistros);

        const malhariasComRegistroIds = meusRegistros.map(r => r.malharia_id);

        const malhariasPendentes = minhasMalharias.filter(m => !malhariasComRegistroIds.includes(m.id));
        const registrosEmAndamento = meusRegistros;

        res.render('registros/painel_operacional', {
            title: 'Meu Painel de Produção',
            dataHoje,
            malhariasPendentes,
            registrosEmAndamento
        });
    } catch (error) {
        console.error(error);
        res.redirect('/');
    }
};

exports.historico = async (req, res) => {
    if (req.user.nivel >= 3) return res.redirect('/registros');

    try {
        const dataBusca = req.query.data || new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).split(',')[0].split('/').reverse().join('-');
        
        let registros = await registrosService.getRegistrosByData(dataBusca);
        let todasMalharias = removerDuplicatas(await malhariasService.getAllMalharias());

        // Apenas malharias ativas são listadas como pendentes
        let malhariasCobrar = todasMalharias.filter(m => m.ativo !== false);

        // Restringe por malharias vinculadas apenas para monitores (coordenador vê todas)
        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            malhariasCobrar = malhariasCobrar.filter(m => permitidas.includes(m.id));
            registros = registros.filter(r => permitidas.includes(r.malharia_id));
        }

        // Blindagem contra registros duplicados no mesmo dia
        registros = removerRegistrosDuplicadosDoMesmoDia(registros);

        const totalMalharias = malhariasCobrar.length;
        const malhariasComRegistroIds = registros.map(r => r.malharia_id);
        const malhariasPendentes = malhariasCobrar.filter(m => !malhariasComRegistroIds.includes(m.id));

        const resumoGeral = await registrosService.getResumoRegistros();
        const primeiraData = resumoGeral.length > 0 ? resumoGeral[0].data_registro : new Date().toISOString().split('T')[0];
        const feriados = await registrosService.getFeriados();

        res.render('registros/index', { 
            title: 'Histórico de Produção', 
            registros, todasMalharias: malhariasCobrar, feriados, feriadosJSON: JSON.stringify(feriados), 
            malhariasPendentes, dataBusca, resumoGeralJSON: JSON.stringify(resumoGeral),
            totalMalharias, primeiraData, isHistoricoPainel: true 
        });
    } catch (error) {
        console.error(error);
        res.redirect('/registros/painel');
    }
};

exports.relatorios = async (req, res) => {
    try {
        const { data_inicio, data_fim, busca, malharia_id } = req.query;
        
        // Padrão de 30 dias
        const hojeObj = new Date();
        const trintaDiasAtras = new Date();
        trintaDiasAtras.setDate(hojeObj.getDate() - 30);
        
        const formatData = (d) => {
            const mes = String(d.getMonth() + 1).padStart(2, '0');
            const dia = String(d.getDate()).padStart(2, '0');
            return `${d.getFullYear()}-${mes}-${dia}`;
        };

        const di = data_inicio || formatData(trintaDiasAtras);
        const df = data_fim || formatData(hojeObj);
        const termo = busca ? busca.toLowerCase().trim() : '';

        let registros = await registrosService.getRegistrosFiltrados(di, df);
        let todasMalharias = removerDuplicatas(await malhariasService.getAllMalharias());

        // Na tela de relatórios passados, mantemos todas as malharias (ativas ou inativas) para filtro,
        // já que uma malharia pode ter produzido antes de ser inativada.

        // Trava para o Monitor só ver e listar as oficinas dele
        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            todasMalharias = todasMalharias.filter(m => permitidas.includes(m.id));
            registros = registros.filter(r => permitidas.includes(r.malharia_id));
        }

        // Filtro por Malharia específica no dropdown
        if (malharia_id) {
            registros = registros.filter(r => String(r.malharia_id) === String(malharia_id));
        }

        // Filtro por Busca de Texto Livre
        if (termo) {
            registros = registros.filter(reg => {
                const malhariaNome = reg.malharia ? reg.malharia.nome.toLowerCase() : '';
                const justifNome = reg.justificativa ? reg.justificativa.nome.toLowerCase() : '';
                const obs = reg.observacao ? reg.observacao.toLowerCase() : '';

                let matchStr = `${malhariaNome} ${justifNome} ${obs}`;

                if (reg.itens && reg.itens.length > 0) {
                    reg.itens.forEach(it => {
                        const procNum = it.processo ? it.processo.numero_processo : '';
                        const orgao = it.processo ? it.processo.orgao.toLowerCase() : '';
                        const prodNome = it.item ? it.item.nome.toLowerCase() : '';
                        matchStr += ` ${procNum} ${orgao} ${prodNome}`;
                    });
                }

                return matchStr.includes(termo);
            });
        }

        // Blindagem contra registros duplicados no mesmo dia
        registros = removerRegistrosDuplicadosDoMesmoDia(registros);

        res.render('registros/relatorios', {
            title: 'Histórico de Relatórios',
            registros,
            todasMalharias, // Aqui exportamos todas, inclusive inativas, para aparecer no Dropdown de Filtro.
            data_inicio: di,
            data_fim: df,
            busca: termo,
            malharia_id: malharia_id || ''
        });
    } catch (error) {
        console.error("Erro no relatorio/historico:", error);
        res.redirect('/registros');
    }
};

exports.historicoPorMalharia = async (req, res) => {
    try {
        const { malharia_id } = req.params;
        
        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            if (!permitidas.includes(parseInt(malharia_id))) {
                return res.redirect('/registros/painel');
            }
        }

        const malharia = await malhariasService.getMalhariaById(malharia_id);
        if (!malharia) return res.redirect('/registros');

        let registros = await registrosService.getRegistrosByMalharia(malharia_id);
        
        // Blindagem contra registros duplicados no mesmo dia
        registros = removerRegistrosDuplicadosDoMesmoDia(registros);

        res.render('registros/historico_malharia', {
            title: `Histórico: ${malharia.nome}`,
            malharia,
            registros,
            user: req.user
        });
    } catch (error) {
        console.error("Erro ao carregar histórico da malharia:", error);
        res.redirect('/registros');
    }
};

exports.store = async (req, res) => {
    try {
        const { data_registro, malharia_id, qtd_internos, meta_calculada, explicacao_meta, justificativa_id, observacao, processos_ids, processo_item_ids, itens_ids, qtds_produzidas, sem_producao } = req.body;
        
        if (req.user.nivel < 3) {
            if (!validarHorarioBrasilia(data_registro)) {
                return res.redirect('/registros/painel'); 
            }
        }

        let avisoSistema = null;
        
        let dtRegistro = data_registro;
        if (!dtRegistro) {
            const brTime = new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" });
            const dataHoraObj = new Date(brTime);
            const ano = dataHoraObj.getFullYear();
            const mes = String(dataHoraObj.getMonth() + 1).padStart(2, '0');
            const dia = String(dataHoraObj.getDate()).padStart(2, '0');
            dtRegistro = `${ano}-${mes}-${dia}`;
        }

        if (req.user.nivel >= 3) {
            const brTime = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
            const [dataParte] = brTime.split(','); 
            const [dia, mes, ano] = dataParte.trim().split('/');
            const hojeBr = `${ano}-${mes}-${dia}`;
            
            if (dtRegistro < hojeBr) {
                avisoSistema = 'Registro retroativo inserido com atraso pelo Gestor.';
            } 
        }

        const dadosRegistro = { 
            data_registro: dtRegistro, 
            malharia_id, qtd_internos, meta_calculada, explicacao_meta, 
            justificativa_id: sem_producao ? justificativa_id : (justificativa_id || null), 
            observacao, 
            aviso_sistema: avisoSistema, 
            criado_por: req.user.id 
        };

        let itensProduzidos = [];
        
        if (!sem_producao && processos_ids) {
            if (Array.isArray(processos_ids)) {
                for(let i=0; i < processos_ids.length; i++){
                    itensProduzidos.push({ 
                        processo_id: processos_ids[i], 
                        processo_item_id: processo_item_ids[i],
                        item_id: itens_ids[i],
                        qtd_produzida: parseInt(qtds_produzidas[i]) 
                    });
                }
            } else if (processos_ids) {
                itensProduzidos.push({ 
                    processo_id: processos_ids, 
                    processo_item_id: processo_item_ids,
                    item_id: itens_ids, 
                    qtd_produzida: parseInt(qtds_produzidas) 
                });
            }
        }

        await registrosService.createRegistroComItens(dadosRegistro, itensProduzidos);
        res.redirect(req.user.nivel < 3 ? '/registros/painel' : '/registros');
    } catch (error) {
        console.error(error);
        res.redirect('/registros'); 
    }
};

exports.edit = async (req, res) => {
    try {
        const { id } = req.params;
        const registro = await registrosService.getRegistroById(id);
        const processos = removerDuplicatas(await processosService.getAllProcessos());
        let malharias = removerDuplicatas(await malhariasService.getAllMalharias());
        
        if (req.user.cargo === 'monitor') {
            const permitidas = req.user.malharias_permitidas || [];
            malharias = malharias.filter(m => permitidas.includes(m.id));
        }

        const justificativas = await registrosService.getTiposJustificativa();
        const todosItens = removerDuplicatas(await itensService.getAllItens()); 
        
        res.render('registros/edit', { 
            title: 'Editar Apontamento', registro, processos, malharias, justificativas,
            todosItensJSON: JSON.stringify(todosItens)
        });
    } catch (error) {
        console.error(error);
        res.redirect('/registros');
    }
};

exports.update = async (req, res) => {
    try {
        const { id } = req.params;
        let { data_registro, malharia_id, qtd_internos, meta_calculada, explicacao_meta, justificativa_id, observacao, processos_ids, processo_item_ids, itens_ids, qtds_produzidas } = req.body;

        const registroExistente = await registrosService.getRegistroById(id);
        if (!registroExistente) return res.redirect('/registros');

        if (!data_registro || data_registro === 'undefined') {
            data_registro = registroExistente.data_registro;
        }

        if (req.user.nivel < 3) {
            if (!validarHorarioBrasilia(data_registro)) {
                return res.redirect('/registros/painel'); 
            }
        }

        const dadosRegistro = { 
            data_registro, 
            malharia_id, 
            qtd_internos, 
            meta_calculada, 
            explicacao_meta, 
            justificativa_id: justificativa_id || null, 
            observacao 
        };

        let itensProduzidos = [];
        if (Array.isArray(processos_ids)) {
            for(let i=0; i < processos_ids.length; i++){
                itensProduzidos.push({ 
                    processo_id: processos_ids[i], 
                    processo_item_id: processo_item_ids[i],
                    item_id: itens_ids[i],
                    qtd_produzida: parseInt(qtds_produzidas[i]) 
                });
            }
        } else if (processos_ids) {
            itensProduzidos.push({ 
                processo_id: processos_ids, 
                processo_item_id: processo_item_ids,
                item_id: itens_ids, 
                qtd_produzida: parseInt(qtds_produzidas) 
            });
        }

        await registrosService.updateRegistroComItens(id, dadosRegistro, itensProduzidos);
        
        if (req.user.nivel < 3) return res.redirect('/registros/painel');
        
        res.redirect(`/registros?data=${data_registro}`);
    } catch (error) {
        console.error("Erro no update:", error);
        res.redirect(`/registros`); 
    }
};

exports.destroy = async (req, res) => {
    try {
        await registrosService.deleteRegistro(req.params.id);
        res.redirect('/registros');
    } catch (error) {
        res.redirect('/registros');
    }
};

exports.storeFeriado = async (req, res) => {
    try {
        const { data_feriado, descricao, malharia_id } = req.body;
        if (!malharia_id) {
            await registrosService.createFeriado({ data_feriado, malharia_id: null, descricao });
        } else {
            const idsMalharias = Array.isArray(malharia_id) ? malharia_id : [malharia_id];
            for (const id of idsMalharias) {
                await registrosService.createFeriado({ data_feriado, malharia_id: parseInt(id), descricao });
            }
        }
        res.redirect('/registros');
    } catch (error) {
        res.redirect('/registros');
    }
};

exports.destroyFeriado = async (req, res) => {
    try {
        await registrosService.deleteFeriado(req.params.id);
        res.redirect('/registros');
    } catch (error) {
        res.redirect('/registros');
    }
};

exports.getMalhariaInfo = async (req, res) => {
    try {
        const malharia = await malhariasService.getMalhariaById(req.params.id);
        res.json(malharia);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};