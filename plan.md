# Reportes comerciales del webhook

## Entregas y aprobación

Trabajar en este orden: semanal, diario, mensual, trimestral y anual. Cada reporte tiene un commit, un push y un despliegue en `wuilliam@192.168.1.26`. Avisar antes del despliegue y, después de verificar el servicio, indicar al dueño cómo probarlo en Telegram. Esperar su aprobación explícita antes de implementar el reporte siguiente. Actualizar el estado en este archivo con cada entrega.

Validar localmente con datos sintéticos, la captura del dry run si todavía está disponible y servicios simulados. Durante el desarrollo, usar esos datos para evitar sincronizaciones con el Google Sheet real, llamadas al modelo y mensajes a Telegram. El reporte desplegado se prueba manualmente después del cierre. Mantener las opciones existentes en `/report` mientras se reemplaza cada período.

| Entrega | Resultado y prueba de aceptación | Estado |
| --- | --- | --- |
| Semanal | Lunes a fecha de cierre, semana anterior al mismo avance, mes frente a los mismos días del mes previo y 30 días frente a los 30 anteriores. Desglose, exposición y hasta tres acciones verificables. Conciliar un cierre real y comprobar los artículos sugeridos. | Probado en Telegram y aprobado. Ajustes de legibilidad junto con el diario. |
| Diario | Día cerrado frente a los cuatro días equivalentes anteriores, con semana y mes al corte. Indicar cuántas fechas tienen registros y distinguir un cero registrado de un día sin filas. | Probado en Telegram y aprobado. |
| Mensual | Participación por tienda, categoría y grupo. Demanda por talla y días observados de exposición con stock a partir de capturas fechadas. Mes actual contra el tramo equivalente y mes pasado contra el mes completo anterior. | Probado en Telegram y aprobado. |
| Trimestral | Evolución por mes y tienda, trimestre anterior e interanual al mismo avance. Cambios de categoría en al menos dos meses completos. Referencias de proveedor cuando el cruce por código conserve el total de unidades. | Aprobado para avanzar. |
| Anual | Evolución mensual, picos observados en ambos años y cambio de surtido por tienda. Mostrar total del período, comparar años completos o el tramo común y marcar cobertura incompleta. | Probado en Telegram y aprobado. |

La revisión de legibilidad deja un resumen predeterminado en los cinco reportes, con las cifras principales y una señal o acción destacada cuando hay evidencia. Para ver fechas, rankings y acciones completas, abrir `/report` y tocar **Ver detalle** y elegir el período. Ambas vistas usan la captura del día y conservan las reglas de cálculo. Validar el formato final en Telegram.

## Revisión de decisiones y aceptación

| Reporte | Pregunta original | Evidencia para decidir |
| --- | --- | --- |
| Diario | ¿Qué prenda y categoría se mueven y qué requiere atención hoy? | Movimiento del día elegido, promedio de los cuatro días equivalentes, contexto semanal y mensual, categorías en el resumen y SKU en el detalle. Mostrar las tiendas sin registros aunque la IA elija otra señal. |
| Semanal | ¿Qué se está acabando, qué saco de depósito y qué display reviso? | Semana, mes y 30 días. Ganador y perdedor con base comparable. Avisar si el saldo del SKU por tienda queda por debajo de sus movimientos de 30 días. Mostrar saldo, talla y ubicación. Distinguir reposición del mismo SKU de prueba con otra variante. Ante ausencia de registros de tienda, dejar pendiente la revisión de rotación. |
| Mensual | ¿Qué gana o pierde peso y dónde pongo énfasis o pruebo publicidad? | Volumen, participación, ganancia y caída de categorías y grupos, ritmo de la última semana del corte y reparto por tienda. Para pauta, cruzar tallas con demanda y saldo conocido, separar display y depósito y confirmar margen. Citar fechas observadas en display y comprobar si la prenda sigue expuesta. |
| Trimestral | ¿Qué tendencia se repite y qué proveedor o referencia merece revisión? | Mostrar la mayor subida y la mayor caída repetidas en meses comparables, además de tiendas, evolución mensual y cobertura de referencias de Compras. |
| Anual | ¿Qué cambio de tienda, categoría o temporada justifica revisar el surtido? | Mostrar alzas y bajas por categoría, aporte por tienda, tramos comunes y picos observados. Mantener los rangos sin registros explícitos. |

El teclado muestra la fecha de Caracas elegida. **Usar cierre de ayer** permite consultar el día anterior después de medianoche. La hora de captura y el corte de ventas son independientes. En detalle se muestran los días con registros por tienda. Si difieren las tiendas o el número de días registrados por tienda, se conservan los totales y se marca base parcial. La comparación semanal también exige los mismos días de la semana por tienda. Los registros no certifican cierres ni calendarios de apertura.

Para evaluar rotación por tipo, la tienda debe tener movimiento de prendas y cada SKU movido debe tener un tipo identificable. Mostrar cuántos días tienen registros en la ventana de 30 días. Las alertas de saldo excluyen SKU retirados. El stock bajo pide verificación y el ajuste de compra requiere plazo, costo y presupuesto. Para aumentar pauta se necesitan margen y resultados de campaña. La selección de recomendaciones se guarda por captura y evidencia en el volumen del reporte para conservarla entre resumen y detalle, incluso tras reiniciar.

## Reglas de negocio y fuentes

- El dueño solicita `/report` manualmente, después del cierre. El día se incluye completo. Fecha comercial en `America/Caracas`. Una tienda sin filas queda como «sin registros» hasta que exista confirmación de cierre. Marcar la fecha de la captura de inventario.
- `Ventas_MASTER` es el origen de movimientos de 2025 y 2026. Usar código, cantidad, fecha, operación, documento, tienda, grupo, categoría y categoría padre. Contar `Venta Directa` y `Apartado`. Emparejar un apartado con un retiro del mismo día por tienda, documento y código cuando haya un par único. Sumar una directa y conservar el apartado original como evidencia. Las filas 2009 y 2010 son el caso confirmado. Los retiros posteriores, abonos, devoluciones y cancelaciones se conservan como eventos separados. Los pares ambiguos requieren revisión.
- `P` (`Ticket_Cerrado`) se corrigió. En la última captura devolvió `0` o `1` en 4.931 filas, con `P2009 = 0` y `P2010 = 1`. Para usar tickets como métrica, conciliar primero los retiros, tickets con varias prendas y fechas de reconocimiento. Las unidades de movimiento, las ventas cerradas y la caja son métricas distintas.
- En `Inventario en Tienda`, `A` identifica el código, `D` el grupo del estilo, `G:H` talla y color, `J` saldo calculado, `R:S` vendido y apartado, `U` tienda o depósito, `Z` quitado y `AG` ubicación. `AG = en-display` identifica exposición en la captura. Validar códigos repetidos y saldos negativos antes de proponer acciones. El saldo calculado por código puede repetirse en varias ubicaciones. Las banderas indican elegibilidad y no se descuentan otra vez de `J`.
- `Deposito/Rodeo` y `Mesanina/Rodeo` son depósitos de Rodeo. Priorizar `Deposito/Rodeo` cuando haya alternativas, por ser más accesible. `Deposito/History` pertenece a History. Preservar el depósito específico, la ubicación, talla y color en cada acción. Distinguir reposición de la variante exacta de una prueba con otra variante del mismo estilo.
- `PANTALON` se asigna a `INFERIORES` en Sheets. En la última captura, los 14 registros de `PANTALON` tenían la categoría padre correcta. Vacíos y errores de categoría conservan sus unidades como «Sin categoría válida». Seguir leyendo los valores ya calculados de Sheets.
- `Compras!A` aporta el código y `Compras!M:N` el proveedor y la referencia. Deduplicar pares idénticos por código. Excluir del desglose de proveedor los códigos con pares incompatibles, conservar sus unidades en los totales e informar cobertura y ambigüedad. Las tres columnas se leen en el mismo lote de Sheets. `STAGING_CEO` usa `Ventas_MASTER!N` para venta cerrada en USD y sirve para contrastar consistencia interna. Para publicar dólares, caja o margen, contrastar con cierres y costos independientes.

## Captura, cálculo y salida

1. Leer únicamente columnas necesarias con `values:batchGet` y credenciales existentes de solo lectura para este flujo. Guardar una captura local fechada, sin documento ni datos de clientes, y publicar la caché de forma atómica. Una solicitud nueva del día sincroniza; las siguientes reutilizan. Permitir actualización manual para correcciones. Abordar incrementalidad solo si se pueden verificar ediciones y borrados históricos.
2. Calcular unidades directas, apartadas, devoluciones, comparables y rankings por tienda, categoría, grupo y variante en código. Si falta cobertura para una comparación, indicarlo y conservar el total registrado. Guardar historial de inventario antes de medir antigüedad en display o quiebres de stock.
3. Dar al modelo métricas agregadas y acciones con evidencia. Verificar las selecciones del modelo contra esas acciones y renderizar las cifras en código. Entregar el resumen determinista cuando falle la IA. Presentar publicidad como prueba sujeta a stock y margen. Para comprar, exigir demanda por talla, cobertura frente al plazo de reposición y presupuesto. Para evaluar publicidad, incorporar gasto y resultados de campaña.
4. Guardar un registro compacto de display con stock por fecha real de captura en el volumen existente. Una actualización sustituye la captura de ese día. Los días se cuentan cuando se observan y pueden ser discontinuos. El mensual indica cuántas fechas tienen captura y requiere dos observaciones para sugerir revisar una variante sin movimiento registrado. El historial empieza con las capturas disponibles del flujo manual.

## Referencias del dry run y traspaso

- Corte comercial del 6 de diciembre de 2026. El semanal reprodujo 38 prendas (37 directas y 1 apartada) frente a 85, el mes al día 34 frente a 25 y los 30 días 253 frente a 106. La captura de stock fue del 8 de diciembre y se usó para sugerencias actuales. El estilo 8565 de Rodeo tenía M y L amarillas guardadas en `rod-depo-07`.
- Se verificaron 17 ventanas, una ejecución local repetible y la lectura agrupada. La captura de sesión `/tmp/7db-report-dry-run/captura.json` es opcional y temporal. Contiene datos comerciales, por lo que queda fuera de Git. Mantener en el repo pruebas sintéticas reproducibles.
- Comprobar las pruebas locales y que el contenedor despliega el commit esperado. Probar los períodos de `/report` mediante sus botones. **Ver detalle** conserva la captura y **Actualizar captura** la renueva. Si falta el catálogo de Compras, tocar **Actualizar captura** antes de seleccionar el trimestre.
