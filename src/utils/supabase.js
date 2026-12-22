import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Función auxiliar para parsear DD/MM/YY y ajustar al próximo domingo
function calcularProximoDomingo(fInicialStr, diasFrecuencia) {
    const [dia, mes, anio] = fInicialStr.split('/').map(Number);
    // Ajuste para formato de 2 dígitos de año (2000+)
    const anioCompleto = anio < 100 ? 2000 + anio : anio;

    // Mes en JS es base 0
    const fecha = new Date(anioCompleto, mes - 1, dia);

    // Sumar días de frecuencia
    fecha.setDate(fecha.getDate() + Number(diasFrecuencia));

    // Ajustar al próximo domingo más cercano (0 = Domingo)
    const diaSemana = fecha.getDay();
    const diasHastaDomingo = (7 - diaSemana) % 7;
    fecha.setDate(fecha.getDate() + diasHastaDomingo);

    // Formatear de regreso a DD/MM/YY
    const d = String(fecha.getDate()).padStart(2, '0');
    const m = String(fecha.getMonth() + 1).padStart(2, '0');
    const y = String(fecha.getFullYear()).slice(-2);

    return `${d}/${m}/${y}`;
}

async function actualizarOrdenes() {
    const CHUNK_SIZE = 1000;
    let from = 0;
    let totalConsultadas = 0;
    let totalAProcesar = 0;
    let totalExitosas = 0;

    console.log('Iniciando consulta y actualización de órdenes por chunks...');

    while (true) {
        const to = from + CHUNK_SIZE - 1;

        // 1. Consultar registros en chunks (máximo 1000 por respuesta de Supabase)
        const { data: ordenes, error } = await supabase
            .from('orders')
            .select('code, info')
            .eq('info->>status', '0')
            .order('code', { ascending: true })
            .range(from, to);

        if (error) {
            console.error(`Error obteniendo órdenes (rango ${from}-${to}):`, error);
            break;
        }

        if (!ordenes || ordenes.length === 0) {
            break;
        }

        totalConsultadas += ordenes.length;

        // 2. Filtrar registros que cumplan las condiciones para cálculo
        const ordenesAProcesar = ordenes.filter(
            o => o.info?.['F inicial'] && o.info?.['Frec. Dias']
        );
        totalAProcesar += ordenesAProcesar.length;

        // 3. Procesar y actualizar en lotes para no saturar conexiones simultáneas
        const BATCH_SIZE = 50;
        let exitosasChunk = 0;

        for (let i = 0; i < ordenesAProcesar.length; i += BATCH_SIZE) {
            const lote = ordenesAProcesar.slice(i, i + BATCH_SIZE);
            const promesas = lote.map(orden => {
                const nuevoVencimiento = calcularProximoDomingo(
                    orden.info['F inicial'],
                    orden.info['Frec. Dias']
                );

                const infoActualizada = {
                    ...orden.info,
                    'Proximo Venc.': nuevoVencimiento
                };

                return supabase
                    .from('orders')
                    .update({ info: infoActualizada })
                    .eq('code', orden.code);
            });

            const resultados = await Promise.allSettled(promesas);
            exitosasChunk += resultados.filter(r => r.status === 'fulfilled').length;
        }

        totalExitosas += exitosasChunk;
        console.log(`Chunk ${from}-${to}: ${exitosasChunk}/${ordenesAProcesar.length} actualizadas (de ${ordenes.length} obtenidas).`);

        // Si el lote devuelto es menor al tamaño del chunk, se alcanzaron todos los registros
        if (ordenes.length < CHUNK_SIZE) {
            break;
        }

        from += CHUNK_SIZE;
    }

    console.log(`Proceso completado: ${totalExitosas}/${totalAProcesar} órdenes actualizadas (${totalConsultadas} consultadas en total).`);
}

async function buscarCodigo(code) {
    const { data: orden, error } = await supabase
        .from('orders')
        .select('*')
        .eq('code', code);

    if (error) {
        console.error('Error obteniendo orden:', error);
        return null;
    }

    return orden;
}

async function statusOnetoZero() {
    const { data: ordenes, error } = await supabase
        .from('orders')
        .select('code, info')
        .eq('info->>status', '1');

    if (error) {
        console.error('Error obteniendo órdenes:', error);
        return;
    }

    const promesas = ordenes.map(orden => {
        const infoActualizada = {
            ...orden.info,
            'status': '0'
        };

        return supabase
            .from('orders')
            .update({ info: infoActualizada })
            .eq('code', orden.code);
    });

    const resultados = await Promise.allSettled(promesas);
    const exitosas = resultados.filter(r => r.status === 'fulfilled').length;
    console.log(`Proceso completado: ${exitosas}/${ordenes.length} actualizadas.`);
}
async function deleteZero() {
    const { data: ordenes, error } = await supabase
        .from('orders')
        .select('code, info')
        .eq('info->>status', '0');

    if (error) {
        console.error('Error obteniendo órdenes:', error);
        return;
    }

    const promesas = ordenes.map(orden => {
        return supabase
            .from('orders')
            .delete()
            .eq('code', orden.code);
    });

    const resultados = await Promise.allSettled(promesas);
    const exitosas = resultados.filter(r => r.status === 'fulfilled').length;
    console.log(`Proceso completado: ${exitosas}/${ordenes.length} actualizadas.`);
}
//statusOnetoZero();
//actualizarOrdenes();
//console.log(await buscarCodigo(8823698));
//deleteZero();
