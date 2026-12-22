# Reportes comerciales del webhook

## Entregas y aprobación

Trabajar en este orden: semanal, diario, mensual, trimestral y anual. Cada reporte tiene un commit, un push y un despliegue en `wuilliam@192.168.1.26`. Avisar antes del despliegue y, después de verificar el servicio, indicar al dueño cómo probarlo en Telegram. Esperar su aprobación explícita antes de implementar el reporte siguiente. Actualizar el estado en este archivo con cada entrega.

Validar localmente con datos sintéticos, la captura del dry run si todavía está disponible y servicios simulados. Durante el desarrollo, usar esos datos para evitar sincronizaciones con el Google Sheet real, llamadas al modelo y mensajes a Telegram. El reporte desplegado se prueba manualmente después del cierre. Mantener las opciones existentes en `/report` mientras se reemplaza cada período.

| Entrega | Resultado y prueba de aceptación | Estado |
| --- | --- | --- |
| Semanal | Últimos 7 días hasta el corte inclusive o los 7 días anteriores. Comparar cada ventana con los 7 días inmediatamente previos, mes frente a los mismos días del mes previo y 30 días frente a los 30 anteriores. Desglose, exposición y hasta tres acciones verificables. Conciliar un cierre real y comprobar los artículos sugeridos. | Probado en Telegram y aprobado. Ajustes de legibilidad junto con el diario. |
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

El semanal incluye **Inventario · Grupos para sacar a piso**. Cruza el movimiento de 30 días con el grupo por tienda y el saldo de sus variantes en la captura. Incluye stock en depósito y dentro de tienda. Basta una variante disponible en `en-display` para excluir el grupo de esa tienda. Ubicaciones o saldos dudosos pasan a verificación. La comparación con los 30 días anteriores exige cobertura comparable de esa tienda. El resumen muestra un grupo por tienda y el detalle hasta dos, con saldo, tallas, ubicaciones, categoría padre y referencias de Compras verificadas por SKU. Las dos vistas indican cuántos candidatos adicionales quedaron fuera. Validado en local. Pendiente de prueba en Telegram.

## Revisión del semanal y plan propuesto · 17/12/2026

Objetivo de lectura en Telegram en 30 segundos. El dueño debe poder identificar qué cambió, qué tienda y grupos lo explican, qué prenda buscar y qué decisión requiere más evidencia. Implementado en el semanal. Pendiente de validación de lectura por el dueño en Telegram.

### Diagnóstico con datos reales

Se reconstruyeron dos cortes en memoria con la captura del 15/12/2026 a las 10:02 a. m. de Caracas. Se usó la selección de respaldo para reproducir el mensaje. El inventario corresponde al 15, incluso al analizar la semana terminada el 13. La captura de la mañana no confirma cierre.

| Hallazgo | Consecuencia para el dueño |
| --- | --- |
| Del 7 al 13 hubo 60 prendas frente a 38. History tuvo 5 días con filas frente a 4. El filtro global de weekly.js suprime los cambios de categoría para ambas tiendas. | Se pierde la lectura de Rodeo, con siete días en ambas semanas. Pasó de 32 a 53. Calzado aportó 8 de las 21 prendas adicionales y Superiores 6. Vestidos lideró con 15 y quedó igual. |
| En Rodeo, Calzado registró 1, 9, 2 y 10 en cuatro semanas completas. Los grupos 8649 y 8763 aportaron 3 cada uno en la última. En 8649 hubo una directa y dos apartados. En 8763 hubo tres directas. | El salto semanal merece seguimiento. La serie alterna subidas y bajadas. Igual volumen puede reflejar distinta composición de la demanda. |
| Al corte del 15 hay 18 prendas en 18 grupos. El ranking muestra tres por orden de código. Las tres alertas de saldo corresponden a una unidad movida por SKU. | Se destacan empates arbitrarios y faltantes aislados. En 5361 se agotó la S y quedan M y L en rod-depo-02. |
| En 8172 se movieron dos M y una S en 30 días. Quedan dos L. En 8142 se movieron dos S en fechas distintas y queda una S, SKU 8151, en rod-depo-09. buildActions propone la M 8143 porque toma la primera alternativa accesible. | Revisar 8142 antes de probar otra talla de 8172. El depósito más cercano solo debe desempatar variantes igualmente pertinentes. |
| storedGroups.js encuentra 10 grupos en Rodeo y 9 en History. El detalle muestra 4 de 19. Se pierde la relación talla, código y ubicación al agrupar listas independientes. | Quince grupos quedan sin acceso desde esa vista. 9215, con demanda S y L y ambas tallas guardadas, queda fuera. En History, el último movimiento del líder 7646 fue el 28/11. |
| La rotación semanal agrupa por tipo. Una venta de otro estilo puede ocultar un grupo inmóvil. La publicidad parte de la categoría líder. La IA solo elige entre acciones precalculadas. | Faltan exposición observada por grupo, tallas disponibles para pauta y evidencia para priorizar. Un cambio de instrucciones al modelo por sí solo no corrige los candidatos. |

### Diseño y criterios de entrega

1. **Una ficha por tienda y grupo.** Calcular una vez por captura y corte. Conservar tipo, categoría padre, proveedor y referencia por SKU verificado, directas, apartados, unidades por talla, fechas distintas, último movimiento, saldo expuesto y guardado por SKU, talla, color y ubicación. Mantener devoluciones aparte. Normalizar tallas decimales equivalentes. Excluir estados incompatibles y llevar a «Verificar» incluso el grupo cuya única ubicación sea dudosa. Distinguir stock de otra tienda y referencias ambiguas. Reutilizar la ficha en alertas, inventario y acciones.
2. **Explicar ventas y tendencias.** Comparar ventanas móviles por tienda y mismos días de la semana. Las cuatro ventanas de tendencia terminan en el corte elegido. Mes y 30 días se calculan al final de cada ventana. El inventario corresponde a la captura actual. Conservar total registrado y causa de cobertura parcial. Mostrar líder por volumen, mayor aporte positivo y negativo en unidades, incluidos grupos que pasan a cero. Conciliar diferencias con el resto y los códigos sin clasificar. Ante empates generalizados, informar el empate. Contextualizar con mes, 30 días y cuatro semanas completas. Probar como criterio inicial de tendencia dos cambios consecutivos del mismo signo en semanas comparables con movimiento en fechas distintas. Marcar rebotes, bases pequeñas y cambios de disponibilidad. Validar el criterio con cortes históricos antes de adoptarlo. Agregar proveedor y referencia juntos para detectar demanda compartida entre estilos, indicando cobertura del cruce.
3. **Ordenar las decisiones.** Separar reponer SKU, exhibir talla demandada de otra variante, probar talla distinta, verificar faltante y revisar compra. Priorizar coincidencia con demanda reciente, repetición en fechas distintas, última fecha y unidades. Desempatar por accesibilidad. Mostrar motivo y alternativa disponible. Revisar compra cuando falten tallas con demanda repetida tras revisar reservas, depósitos y otras tiendas. Exigir plazo, costo y presupuesto para cuantificar. Revisar rotación por grupo y categoría con días de exposición observados y días con registros. Proponer pauta solo para grupos con demanda y tallas disponibles, indicando qué exhibir primero y qué margen validar. Conservar una sola acción principal por grupo y tienda.
4. **Telegram en dos niveles.** Resumen de hasta unas 900 letras y signos con resultado, motor, freno, mes, 30 días y hasta tres acciones. Mostrar fecha de captura y advertencias que cambien la decisión. Botones Ventas, Grupos, Sacar a piso, Faltantes y Exhibición y pauta. En cada vista, filtrar por tienda, paginar y regresar sobre la misma captura. Cada ficha debe vincular talla con SKU, saldo y ubicación. Permitir recorrer todos los grupos. Mantener Ver detalle y el selector de corte. Evitar repetir acciones en el mismo mensaje.
5. **Interpretación y seguimiento.** Entregar al modelo solo evidencias agregadas y candidatos validados, con sus límites. Pedir una explicación breve de prioridad y qué comprobar. Validar identificadores y cifras, conservar alertas esenciales y respaldo determinista. En el siguiente cierre comprobar si el grupo apareció en display y qué movimiento registró después. Si falta captura, marcar seguimiento pendiente. Para evaluar publicidad hacen falta datos de campaña. Evitar atribuir causalidad a la exhibición.

### Ajustes después de la revisión adversarial

- Priorizar coincidencia de talla y repetición en fechas distintas antes de elegir SKU y depósito. La referencia de Compras se verifica por código. La categoría padre se obtiene de movimientos del grupo. Para sugerir pauta se requieren dos fechas de demanda de la talla y dos unidades expuestas del SKU. Son criterios iniciales para probar.
- Calcular cambios por tienda con días de semana equivalentes. Las señales de cuatro semanas exigen siete días con registros por semana. Informar el repunte y evitar interpretar saltos aislados como crecimiento sostenido.
- El modelo selecciona acciones con motivos verificados. Se presentan con texto y cantidades calculados localmente. El seguimiento identifica la primera venta o apartado en fecha posterior a la primera captura observada del grupo en la ventana, sin atribuirlo a una acción del usuario.
- Los botones del semanal editan el mismo mensaje. Guardar hasta 16 reportes en memoria durante una hora como máximo, separados por bot, chat, usuario y mensaje. Una nueva captura no altera reportes abiertos. Tras reiniciar o caducar, generar otro semanal desde /report.
- Validación local con la captura del 15/12. Rodeo explica 14 de 21 prendas adicionales con Calzado y Superiores al domingo 13. Al corte del 15 se identifican 10 grupos guardados en Rodeo y 9 en History. Primero aparecen 8142 y 9215 en Rodeo.

### Pruebas de aceptación

- Reproducir con datos sintéticos los dos cortes, incluidos empates, venta directa y apartado, duplicados, faltantes, tiendas con cobertura distinta y referencias incompletas. Verificar que la suma por tienda concilie con el total y que un retiro no duplique la prenda.
- El domingo 13 debe conservar el análisis de Rodeo y explicar la limitación de History. El corte del 15 debe ofrecer la S de 8142, localizar las dos tallas de 9215, distinguir las L de 8172 como prueba y evitar declarar agotado todo el 5361.
- Poder localizar los 19 grupos sin omisiones ni repeticiones. Probar paginación, captura renovada, fallo del modelo y longitud de mensajes. Cero consultas nuevas a Sheets por navegar.
- Validar la lectura con el dueño en Telegram tras el despliegue solicitado. Medir si en 30 segundos identifica tienda, cambio, grupo, talla y acción. Después de probar el semanal, decidir qué adaptar al diario, mensual, trimestral y anual.

## Rediseño por período · 18/12/2026

Los botones usan vistas precalculadas de la misma captura. Navegar entre tiendas, páginas y detalle no consulta Sheets ni el modelo. Conservar hasta 16 reportes abiertos durante una hora, con acceso limitado al usuario, chat, bot y mensaje originales.

- Diario. Mostrar directas, apartadas y devoluciones, diferencias contra cuatro días equivalentes por tienda y contexto semanal y mensual. En Grupos, Sacar a piso y Faltantes, cruzar los grupos movidos en el día con demanda de 30 días y saldo de la captura. Probar la próxima apertura y los cierres sin registros.

- Mensual. Comparar categorías y grupos por tienda con el mes anterior y mostrar cambios hasta cero. Distinguir exposición observada durante el mes de acciones sobre stock actual y demanda reciente de los últimos 30 días. Si las tallas demandadas están guardadas, verificar exhibición antes de pauta.

- Trimestral. Separar trimestre anterior e interanual por tienda. Mostrar cambios repetidos en dos meses completos, grupos y referencias ordenadas por meses con demanda. Comparar proveedores solo con referencias completas y períodos comparables.

- Anual. Separar total del año y tramo común por tienda. Mostrar categorías líderes por mes, referencias, grupos y picos de ambos años con meses completos comparables. Sin año previo conservar el volumen registrado y evitar atribuir estacionalidad.

## Oportunidades de inventario

Abrir desde /report y elegir tienda en cada vista. Se reutiliza la captura del día y se incorporan M y N de Inventario en Tienda en el mismo lote. Si falta el precio en una captura antigua, usar Actualizar captura. Ignorar AD, AF y W.

- Tendencias. Ventas directas y apartados por tienda en ventanas de 7, 14 y 30 días. Comparar solo con cobertura equivalente. Son indicios de demanda observada en ventas.
- Sacar hoy y Novedades. Buscar coincidencias del grupo y talla en los últimos 7 días o de otros grupos con el mismo tipo, talla y color en dos fechas distintas. Mostrar una variante por grupo y sección. M y N numéricos positivos indican precio definido. Sugerido, vacío o cero indica novedad. Errores y negativos requieren verificación.
- Rotar. Revisar grupos sin movimientos registrados en 30 días y vistos en al menos dos capturas, junto con una alternativa del mismo tipo. Trasladar exige demanda repetida del mismo grupo y talla, sin stock local ni movimiento reciente de esa talla en origen.
- Verificar. Rodeo o History requieren en-display. Depósitos y Mesanina requieren una ubicación válida para recomendar movimientos. Preguntar por la ubicación real de los casos dudosos.
- Todos los reportes de Telegram abren sin IA. El menú Analista comercial agrupa Prioridades de hoy, Estrategia semanal y Evaluar oportunidades. Solo 💰 envía a Gemini un resumen de señales y candidatos. Se validan identificadores y se conservan hasta cinco decisiones por análisis. La caché distingue modelo, instrucciones, evidencia y captura. Si falla el modelo se muestra el resultado local.
- Los modelos se configuran por función mediante `GEMINI_REPORT_MODEL` (gemini-4-neon), `GEMINI_COMMAND_MODEL` y `GEMINI_RECEIPT_MODEL` (gemini-3.5-flash-lite). El webhook ya no usa `GEMINI_MODEL` para estas tareas.
- Categorías y tipos agrupa cada tipo dentro de su categoría padre. El dato faltante del tipo solo se recupera si el código es único y coincide el grupo. La categoría padre requiere una relación histórica inequívoca.
- Sin exhibir incluye los grupos guardados de cada tienda. Sacar hoy distingue reposición de talla, prueba de otra talla y prueba por similitud. Para traslados por tipo y talla se exige demanda en dos fechas, ausencia de saldo local y al menos dos unidades elegibles en origen. Compras señala faltantes con movimientos en dos fechas, sin proponer cantidades.
- Seguimiento conserva durante 30 días los códigos destacados del resumen de Oportunidades entregado. Busca una captura posterior en piso y cuenta movimientos posteriores a esa fecha. La asociación temporal no demuestra causalidad.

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
