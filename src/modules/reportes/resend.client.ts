import { Injectable } from '@nestjs/common';

export interface Mail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachments: Array<{ filename: string; content: string }>;
}

export class MailError extends Error {
  /**
   * @param rechazado true si el proveedor confirmó que NO lo mandó. En false
   * (timeout, 5xx) pudo haber salido: hay que reintentar con la misma clave.
   */
  constructor(
    message: string,
    readonly rechazado: boolean,
  ) {
    super(message);
  }
}

// API HTTP y no SMTP: Railway restringe los puertos SMTP según el plan.
@Injectable()
export class ResendClient {
  /** Devuelve el id del mail, o null si esa clave ya se había enviado. */
  async enviar(
    apiKey: string,
    clave: string,
    mail: Mail,
  ): Promise<string | null> {
    let res: Response;
    let body: { id?: string; name?: string; message?: string };
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `nursery-report/${clave}`,
        },
        body: JSON.stringify(mail),
        signal: AbortSignal.timeout(30_000),
      });
      body = (await res.json().catch(() => ({}))) as typeof body;
    } catch (err) {
      throw new MailError(`Resend: ${(err as Error).message}`, false);
    }
    if (res.ok) return body.id ?? null;
    // Misma clave con otro contenido: un intento anterior sí había salido.
    if (body.name === 'invalid_idempotent_request') return null;
    throw new MailError(
      `Resend ${res.status}: ${body.message ?? body.name ?? 'sin detalle'}`,
      res.status < 500 && res.status !== 409 && res.status !== 429,
    );
  }
}
