/**
 * Aplicaciones de SIGEM, en el orden en que se muestran.
 *
 * Para agregar una: crear su carpeta con un index.jsx que la describa y sumarla
 * aquí. Para quitarla: sacarla de esta lista y borrar su carpeta. Nada más las
 * nombra (ver docs/agregar-una-aplicacion.md).
 */
import administracion from "./administracion";
import mantencion from "./mantencion";
import metricas from "./metricas";
import supervision from "./supervision";

export default [administracion, metricas, supervision, mantencion];
