# Reporte semanal de nursery

Una vez por semana se manda un mail (en inglés) con un Excel de todo lo que está en nursery **en ese momento**. Si no hay bandejas, el mail sale igual y lo aclara.

El Excel tiene dos hojas: **Summary** (una fila por bache; más de una si mezcla lotes de semilla, fechas de entrada o carencias) y **Trays** (una fila por bandeja). No incluye cooling period ni historial.

## Puesta en marcha

1. Crear la cuenta en [Resend](https://resend.com) y verificar el dominio del remitente (registros DNS). Sin dominio verificado, Resend solo deja mandar a la dirección de la propia cuenta.
2. Crear una API key con permiso de envío.
3. Cargar las variables en Railway:

| Variable | Valor |
| --- | --- |
| `NURSERY_REPORT_ENABLED` | `true` para activar el envío semanal. Por defecto `false` |
| `NURSERY_REPORT_DAY` | Día en inglés: `monday` … `sunday`. Por defecto `monday` |
| `NURSERY_REPORT_TIME` | `HH:MM`, hora de Australia/Sydney. Por defecto `07:00` |
| `NURSERY_REPORT_TO` | Destinatarios separados por comas (máximo 50). Se ven entre ellos |
| `NURSERY_REPORT_FROM` | Ej.: `Agrisano <reports@dominio-verificado.com>` |
| `NURSERY_REPORT_TENANT_ID` | Tenant del reporte: `00000000-0000-0000-0000-000000000001`. Vacío = `SEED_TENANT_ID` |
| `RESEND_API_KEY` | La key del paso 2 |

4. Probar con `POST /reportes/nursery/enviar` antes de poner `NURSERY_REPORT_ENABLED=true`: el envío manual no depende de esa variable. **Manda a los destinatarios configurados**, así que para probar conviene dejar solo el propio.

Si falta una variable o está mal, la API arranca igual, no manda el reporte semanal y deja `nursery_report_misconfigured` en el log con los nombres.

## Cómo se comporta

- Revisa cada 10 minutos, así que sale hasta 10 minutos después de la hora configurada.
- Si el servidor estaba caído o Resend falló, reintenta cada media hora durante 24 horas. Pasado ese plazo, esa semana no sale solo: queda el envío manual.
- Un solo envío programado por semana, aunque haya varias instancias. El manual es aparte y no lo reemplaza.
- "Enviado" significa que Resend aceptó el mail. Los rebotes se ven en el panel de Resend.

## Endpoints

Solo `admin_global`. Con otro rol: 403.

### `GET /reportes/nursery/excel`

Descarga el Excel del momento, del tenant de la sesión. Devuelve el archivo, no JSON: pedirlo como `blob`. El nombre viene en `Content-Disposition`, pero CORS no expone ese header: ponerlo desde el front (`nursery-report-YYYY-MM-DD.xlsx`).

### `POST /reportes/nursery/enviar`

Sin body. Manda el mail en el momento y responde 200 con el envío (mismo formato que la lista). Puede tardar hasta 30 segundos: deshabilitar el botón mientras tanto.

| HTTP | Code | Cuándo |
| --- | --- | --- |
| 409 | `REPORTE_MAIL_NO_CONFIGURADO` | Faltan variables; `details.variables` dice cuáles |
| 409 | `REPORTE_TENANT_NO_HABILITADO` | El tenant de la sesión no es el del reporte (p. ej. el de pruebas) |
| 502 | `REPORTE_ENVIO_FALLIDO` | Resend no lo aceptó; `details.motivo` dice por qué |

### `GET /reportes/nursery/envios`

Últimos 50 envíos, del más nuevo al más viejo:

```json
{
  "id": "0b6f3c1e-6a55-4a51-9d0e-6f1f3f0f7c11",
  "origen": "programado",
  "periodo": "2026-12-21",
  "estado": "enviado",
  "intentos": 1,
  "destinatarios": ["someone@example.com"],
  "bandejas": 47,
  "error": null,
  "created_at": "2026-12-20T20:00:00.000Z",
  "enviado_at": "2026-12-20T20:00:01.000Z"
}
```

`origen`: `programado` o `manual`. `estado`: `enviando`, `enviado` o `fallido`.
