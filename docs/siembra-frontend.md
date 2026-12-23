# Modulo Siembra y Bandejas - Guia para Frontend

## 1. Objetivo del modulo

El modulo de siembra registra una siembra realizada en un establecimiento y genera automaticamente sus bandejas asociadas.

Una siembra representa el evento principal:

- En que establecimiento se realizo.
- En que fecha.
- Que usuario la creo.
- Que observaciones tiene.
- Que bandejas se generaron.

Una bandeja representa una unidad generada por la siembra. Cada bandeja queda asociada a:

- Una siembra.
- Un lote de semilla.
- Un lote de sustrato.
- Un establecimiento.
- Un estado operativo.

Actualmente, las bandejas de este modulo son de solo lectura desde `BandejaController` (no hay `PATCH`/`DELETE` de bandeja individual). Se crean automaticamente al crear una siembra, en estado `cooling_period`, y avanzan de estado mediante acciones en bloque sobre la siembra (`POST /siembras/:id/ingresar-nursery`) o mediante el modulo de trasplante.

Controladores del modulo:

- `SiembraController`: rutas bajo `/siembras`.
- `BandejaController`: rutas bajo `/bandejas`.

No hay prefijo global `/api` configurado en `main.ts`, por lo tanto las rutas son directas sobre el host base.

Ejemplo:

```txt
http://localhost:3000/siembras
```

## 2. Base URL

En desarrollo local:

```txt
http://localhost:3000
```

El puerto por defecto es `3000`, salvo que el backend se levante con otra variable `PORT`.

## 3. Autenticacion

Todos los endpoints de siembras y bandejas requieren JWT.

Header obligatorio:

```http
Authorization: Bearer <access_token>
```

El token se obtiene con:

```http
POST /auth/login
```

Body:

```json
{
  "email": "admin@agrisano.com",
  "password": "password"
}
```

Respuesta esperada:

```json
{
  "access_token": "jwt...",
  "refresh_token": "jwt..."
}
```

Importante: los roles quedan dentro del JWT al momento del login. Si se cambian roles en base de datos, el usuario debe volver a iniciar sesion para obtener un token nuevo.

## 4. Tenancy

El modulo trabaja siempre dentro del tenant actual.

El tenant puede venir:

- Dentro del JWT como `tenant_id`.
- Por header `x-tenant-id`.
- Opcionalmente por header `x-tenant-key`, segun configuracion del backend.

Headers recomendados:

```http
Authorization: Bearer <access_token>
x-tenant-id: 00000000-0000-0000-0000-000000000001
```

Si falta tenant, el backend puede responder:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 400,
  "error": {
    "code": "TENANT_REQUIRED",
    "message": "Tenant is required"
  },
  "timestamp": "2026-06-04T22:00:00.000Z",
  "path": "/siembras"
}
```

Tambien puede responder `401` si el tenant del header no coincide con el tenant del token.

## 5. Roles y permisos

El modulo usa `JwtAuthGuard` y `RolesGuard`.

Tabla de permisos:

| Endpoint | Roles permitidos |
| --- | --- |
| `GET /siembras` | Cualquier usuario autenticado |
| `GET /siembras/:id` | Cualquier usuario autenticado |
| `POST /siembras` | `operario`, `supervisor`, `admin_global` |
| `POST /siembras/:id/ingresar-nursery` | `operario`, `supervisor`, `admin_global` |
| `PATCH /siembras/:id` | `supervisor`, `admin_global` |
| `DELETE /siembras/:id` | `admin_global` |
| `GET /bandejas` | Cualquier usuario autenticado |
| `GET /bandejas/:id` | Cualquier usuario autenticado |

Notas:

- Listar y obtener siembras/bandejas no tienen decorador `@Roles`, pero siguen requiriendo JWT.
- Crear siembra requiere `operario`, `supervisor` o `admin_global`.
- Ingresar bandejas a nursery requiere `operario`, `supervisor` o `admin_global` (mismos roles que crear siembra).
- Editar siembra (fechas, lotes, cantidad y observaciones) requiere `supervisor` o `admin_global`.
- Eliminar siembra requiere `admin_global`.
- El rol `admin` no habilita automaticamente las acciones de este modulo si no esta listado arriba.

## 6. Formato general de respuestas exitosas

Respuesta simple:

```json
{
  "ok": true,
  "data": {}
}
```

Respuesta paginada:

```json
{
  "ok": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 100
  }
}
```

## 7. Formato general de errores

Todos los errores pasan por el filtro global y mantienen este formato:

```json
{
  "ok": false,
  "requestId": "73f4ee70-9f53-4a2a-a14e-e165cf68f6d6",
  "statusCode": 403,
  "error": {
    "code": "AUTH_FORBIDDEN",
    "message": "Forbidden resource"
  },
  "timestamp": "2026-06-04T22:50:14.989Z",
  "path": "/siembras"
}
```

Codigos relevantes para frontend:

| HTTP | Code | Motivo comun |
| --- | --- | --- |
| `400` | `BAD_REQUEST` | Body o query invalida |
| `400` | `TENANT_REQUIRED` | Falta tenant requerido |
| `401` | `AUTH_INVALID` | Token ausente, invalido o tenant mismatch |
| `403` | `AUTH_FORBIDDEN` | El usuario no tiene rol permitido |
| `404` | `SIEMBRA_NOT_FOUND` | Siembra no encontrada o fuera del tenant |
| `404` | `BANDEJA_NOT_FOUND` | Bandeja no encontrada o fuera del tenant |
| `404` | `NOT_FOUND` | Establecimiento o lote no encontrado |
| `409` | `SIEMBRA_HAS_TRASPLANTADAS` | Editar fechas o lotes de una siembra con bandejas trasplantadas, o eliminarla cuando ya no le queda nada sin trasplantar |
| `409` | `SIEMBRA_HAS_DESCARTADAS` | Igual que el anterior, con bandejas descartadas |
| `409` | `SIEMBRA_BANDEJAS_MIXTAS` | Las bandejas tienen lotes (o estados) distintos entre si y no se pueden editar en bloque |
| `409` | `SIEMBRA_SIN_BANDEJAS_DISPONIBLES` | Cambiar la cantidad cuando ya no quedan bandejas sin trasplantar |
| `422` | `SIEMBRA_FECHA_INVALIDA` | Fecha de siembra inexistente, futura o posterior a la entrada a nursery |
| `422` | `SIEMBRA_FECHA_ENTRADA_INVALIDA` | Fecha de entrada inexistente, futura, anterior a la siembra o posterior a la primera aplicacion |
| `422` | `LOTE_TIPO_INCORRECTO` | Lote de semilla/sustrato con tipo incorrecto |
| `422` | `LOTE_ESTABLECIMIENTO_MISMATCH` | Lote de semilla/sustrato pertenece a otro establecimiento distinto al de la siembra |
| `422` | `SIEMBRA_SIN_BANDEJAS_EN_COOLING` | La siembra no tiene bandejas en `cooling_period` para ingresar a nursery |
| `429` | `RATE_LIMITED` | Demasiadas requests |
| `500` | `INTERNAL` | Error interno |

Errores de validacion pueden incluir `details.validationErrors`:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 400,
  "error": {
    "code": "BAD_REQUEST",
    "message": "bandejas must contain at least 1 elements",
    "details": {
      "validationErrors": [
        {
          "message": "bandejas must contain at least 1 elements"
        }
      ]
    }
  },
  "timestamp": "2026-06-04T22:00:00.000Z",
  "path": "/siembras"
}
```

## 8. Modelos de datos

### Siembra

```ts
type Siembra = {
  id: string;
  tenant_id: string | null;
  establecimiento_id: string;
  fecha: string;
  observaciones: string | null;
  usuario_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};
```

Ejemplo:

```json
{
  "id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
  "tenant_id": "00000000-0000-0000-0000-000000000001",
  "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
  "fecha": "2026-06-04",
  "observaciones": "Siembra de prueba",
  "usuario_id": "e4560fcf-423c-4ebb-adc1-4d4259dadefe",
  "created_at": "2026-06-04T19:03:01.913Z",
  "updated_at": "2026-06-04T19:03:01.913Z",
  "deleted_at": null
}
```

### Bandeja

```ts
type BandejaEstado = "cooling_period" | "en_nursery" | "trasplantada";

type Bandeja = {
  id: string;
  tenant_id: string | null;
  siembra_id: string;
  lote_semilla_id: string;
  lote_sustrato_id: string;
  estado: BandejaEstado;
  fecha_entrada_nursery: string | null;
  fecha_trasplante: string | null;
  mesa_id: string | null;
  codigo: string;
  establecimiento_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};
```

Notas sobre el ciclo de vida de `estado`:

- `cooling_period`: estado inicial, seteado automaticamente al crear la siembra. `fecha_entrada_nursery` es `null`.
- `en_nursery`: se llega via `POST /siembras/:id/ingresar-nursery` (accion manual, en bloque por siembra). `fecha_entrada_nursery` queda seteada con la fecha/hora de la transicion, o con la fecha pasada que se haya informado en el body (ver 10.6).
- `trasplantada`: se llega via el modulo de trasplante. Solo bandejas `en_nursery` pueden trasplantarse.

`codigo` es un identificador unico generado automaticamente por el backend (UUID) al crear la bandeja. Nunca es `null` y no se puede editar desde frontend.

Ejemplo (bandeja recien creada, en `cooling_period`):

```json
{
  "id": "b8f0ca94-e4da-4b43-83f4-0916990c14d2",
  "tenant_id": "00000000-0000-0000-0000-000000000001",
  "siembra_id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
  "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
  "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
  "estado": "cooling_period",
  "fecha_entrada_nursery": null,
  "fecha_trasplante": null,
  "mesa_id": null,
  "codigo": "3f9c1a2e-4b7d-4e1a-9c3f-1a2e4b7d4e1a",
  "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
  "created_at": "2026-06-04T22:00:00.000Z",
  "updated_at": "2026-06-04T22:00:00.000Z",
  "deleted_at": null
}
```

### Siembra con bandejas

`GET /siembras/:id` y `POST /siembras` devuelven la siembra con arreglo `bandejas`.

Cada bandeja puede incluir referencias basicas a lote:

```ts
type LoteRef = {
  id: string;
  numero_lote: string;
  tipo: "semilla" | "sustrato";
};

type BandejaWithRefs = Bandeja & {
  lote_semilla?: LoteRef;
  lote_sustrato?: LoteRef;
};

type SiembraWithBandejas = Siembra & {
  bandejas: BandejaWithRefs[];
};
```

## 9. DTOs usados por frontend

### CreateSiembraDto

Body para crear:

```ts
type CreateSiembraDto = {
  establecimiento_id: string;
  fecha?: string;
  observaciones?: string;
  bandejas: BandejaGroupDto[];
};

type BandejaGroupDto = {
  lote_semilla_id: string;
  lote_sustrato_id: string;
  cantidad: number;
};
```

Validaciones:

- `establecimiento_id`: obligatorio, UUID.
- `fecha`: opcional, fecha ISO. Recomendado `YYYY-MM-DD`.
- `observaciones`: opcional, string.
- `bandejas`: obligatorio, array con al menos un elemento.
- `bandejas[].lote_semilla_id`: obligatorio, UUID, debe apuntar a un lote tipo `semilla`.
- `bandejas[].lote_sustrato_id`: obligatorio, UUID, debe apuntar a un lote tipo `sustrato`.
- `bandejas[].cantidad`: obligatorio, entero, minimo `1`.

Ejemplo:

```json
{
  "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
  "fecha": "2026-06-04",
  "observaciones": "Siembra generada desde frontend",
  "bandejas": [
    {
      "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
      "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
      "cantidad": 10
    }
  ]
}
```

Reglas de negocio:

- El establecimiento debe existir dentro del tenant.
- `lote_semilla_id` debe existir y ser `tipo=semilla`.
- `lote_sustrato_id` debe existir y ser `tipo=sustrato`.
- Si el lote de semilla o sustrato tiene `establecimiento_id` seteado, debe coincidir con `establecimiento_id` de la siembra. Si el lote no tiene establecimiento asignado (catalogo compartido), no se valida. Si no coincide, `422 LOTE_ESTABLECIMIENTO_MISMATCH`.
- Si no se envia `fecha`, el backend usa la fecha actual del servidor en formato `YYYY-MM-DD`.
- Por cada grupo, se crean `cantidad` bandejas.
- Todas las bandejas se crean con estado inicial `cooling_period` (no `en_nursery`). Para pasarlas a `en_nursery` hay que usar `POST /siembras/:id/ingresar-nursery`.
- Todas las bandejas toman `establecimiento_id` de la siembra.
- Cada bandeja recibe un `codigo` unico autogenerado por el backend.

### UpdateSiembraDto

Todos los campos son opcionales: **lo que no viene no se modifica**.

```ts
type UpdateSiembraDto = {
  fecha?: string;                       // YYYY-MM-DD
  fecha_entrada_nursery?: string;       // YYYY-MM-DD
  lote_semilla_id?: string;             // uuid
  lote_sustrato_id?: string;            // uuid
  lote_vermiculita_id?: string | null;  // null = sin vermiculita
  cantidad?: number;                    // entero, 1 a 5000
  observaciones?: string | null;        // null = vaciar, max 2000
};
```

`cantidad` es la cantidad de bandejas **sin trasplantar ni descartar** (`cooling_period` o `en_nursery`) que tienen que quedar, no el total sembrado. En un bache sin trasplantes ambos numeros coinciden.

Cualquier otro campo (`establecimiento_id`, `usuario_id`, `bandejas`, ...) responde `400 BAD_REQUEST`.

### QuerySiembrasDto

Query params para listar siembras:

```ts
type QuerySiembrasDto = {
  page?: number;
  limit?: number;
  establecimiento_id?: string;
  fecha_desde?: string;
  fecha_hasta?: string;
  sortBy?: string;
  sortOrder?: "ASC" | "DESC";
};
```

Validaciones y comportamiento:

- `page`: opcional, entero, minimo 1. Default: `1`.
- `limit`: opcional, entero, minimo 1, maximo 200. Default: `20`.
- `establecimiento_id`: opcional, UUID.
- `fecha_desde`: opcional, fecha ISO.
- `fecha_hasta`: opcional, fecha ISO.
- `sortBy`: opcional. Valores permitidos reales: `fecha`, `created_at`.
- `sortOrder`: opcional. Valores permitidos: `ASC`, `DESC`.
- Si `sortBy` no es permitido, el backend ordena por `created_at DESC`.

Ejemplo:

```txt
/siembras?page=1&limit=10&establecimiento_id=1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731&fecha_desde=2026-01-01&fecha_hasta=2026-12-31&sortBy=fecha&sortOrder=DESC
```

### QueryBandejasDto

Query params para listar bandejas:

```ts
type QueryBandejasDto = {
  page?: number;
  limit?: number;
  establecimiento_id?: string;
  siembra_id?: string;
  lote_semilla_id?: string;
  lote_vermiculita_id?: string;
  mesa_id?: string;
  estado?: "cooling_period" | "en_nursery" | "trasplantada" | "descartada";
  sortBy?: string;
  sortOrder?: "ASC" | "DESC";
};
```

Validaciones y comportamiento:

- `page`: opcional, entero, minimo 1. Default: `1`.
- `limit`: opcional, entero, minimo 1, maximo 200. Default: `20`.
- `establecimiento_id`: opcional, UUID.
- `siembra_id`: opcional, UUID.
- `lote_semilla_id`: opcional, UUID.
- `lote_vermiculita_id`: opcional, UUID.
- `mesa_id`: opcional, UUID. Lista las bandejas que estan en esa mesa.
- `estado`: opcional. Valores permitidos: `cooling_period`, `en_nursery`, `trasplantada`, `descartada`.
- `sortBy`: opcional. Valores permitidos reales: `fecha_entrada_nursery`, `created_at`.
- `sortOrder`: opcional. Valores permitidos: `ASC`, `DESC`.

#### BREAKING: `estado` ya no tiene default `en_nursery`

**Antes**: si no se enviaba `estado`, el backend filtraba `en_nursery` por su cuenta.

**Ahora**: sin `estado` se devuelven todas las bandejas **menos las descartadas**. Para ver solo las de nursery hay que **enviar `estado=en_nursery` explicitamente**.

Que hacer si tu pantalla hoy no manda `estado`:

| Pantalla | Cambio |
|---|---|
| Mostraba "bandejas en nursery" y no mandaba `estado` | Agregar `&estado=en_nursery`. Sin eso ahora vas a ver tambien las de cooling y las trasplantadas. |
| Sumaba `meta.total` de tres llamadas (una por estado) para tener el total de la partida | Una sola llamada sin `estado` alcanza. |
| Ya mandaba `estado` explicito | No cambia nada. |

Las descartadas nunca aparecen sin pedirlas: `estado=descartada` es la unica via para verlas. Es la misma convencion que el borrado logico, con la diferencia de que aca el registro se conserva entero y se puede consultar. Ver `docs/bandejas-descarte-frontend.md`.

El orden lleva `id` como desempate. Antes, dos bandejas de la misma siembra compartian `created_at` al microsegundo y podian repetirse entre paginas o no aparecer en ninguna.

Cada bandeja suma el campo `descarte`, que es `null` salvo que este descartada:

```ts
descarte: {
  motivo: BandejaDescarteMotivo;
  fecha_descarte: string;   // ISO
  estado_anterior: BandejaEstado;
} | null;
```

Ejemplos:

```txt
/bandejas?page=1&limit=20&estado=en_nursery&sortBy=created_at&sortOrder=DESC
/bandejas?mesa_id=<uuid>
/bandejas?siembra_id=<uuid>&estado=descartada
```

## 10. Endpoints de siembras

### 10.1. Listar siembras

```http
GET /siembras
```

Roles:

- Cualquier usuario autenticado.

Headers:

```http
Authorization: Bearer <access_token>
x-tenant-id: <tenant_id>
```

Query params:

| Param | Tipo | Requerido | Default | Descripcion |
| --- | --- | --- | --- | --- |
| `page` | number | No | `1` | Pagina actual |
| `limit` | number | No | `20` | Cantidad por pagina, maximo `200` |
| `establecimiento_id` | uuid | No | - | Filtra por establecimiento |
| `fecha_desde` | string | No | - | Fecha minima |
| `fecha_hasta` | string | No | - | Fecha maxima |
| `sortBy` | string | No | `created_at` | `fecha` o `created_at` |
| `sortOrder` | string | No | `DESC` | `ASC` o `DESC` |

Ejemplo:

```http
GET /siembras?page=1&limit=10&fecha_desde=2026-01-01&fecha_hasta=2026-12-31&sortBy=fecha&sortOrder=DESC
```

Respuesta `200`:

```json
{
  "ok": true,
  "data": [
    {
      "id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
      "tenant_id": "00000000-0000-0000-0000-000000000001",
      "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
      "fecha": "2026-06-04",
      "observaciones": "Siembra de prueba",
      "usuario_id": "e4560fcf-423c-4ebb-adc1-4d4259dadefe",
      "created_at": "2026-06-04T19:03:01.913Z",
      "updated_at": "2026-06-04T19:03:01.913Z",
      "deleted_at": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 1
  }
}
```

Errores comunes:

- `401 AUTH_INVALID`: token invalido o ausente.
- `400 TENANT_REQUIRED`: falta tenant.
- `400 BAD_REQUEST`: query invalida.

### 10.2. Crear siembra con bandejas

```http
POST /siembras
```

Roles:

- `operario`
- `supervisor`
- `admin_global`

Body:

```json
{
  "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
  "fecha": "2026-06-04",
  "observaciones": "Siembra generada desde frontend",
  "bandejas": [
    {
      "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
      "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
      "cantidad": 2
    }
  ]
}
```

Respuesta `201`:

```json
{
  "ok": true,
  "data": {
    "id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
    "tenant_id": "00000000-0000-0000-0000-000000000001",
    "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
    "fecha": "2026-06-04",
    "observaciones": "Siembra generada desde frontend",
    "usuario_id": "e4560fcf-423c-4ebb-adc1-4d4259dadefe",
    "created_at": "2026-06-04T22:00:00.000Z",
    "updated_at": "2026-06-04T22:00:00.000Z",
    "deleted_at": null,
    "bandejas": [
      {
        "id": "b8f0ca94-e4da-4b43-83f4-0916990c14d2",
        "siembra_id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
        "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
        "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
        "estado": "cooling_period",
        "fecha_entrada_nursery": null,
        "fecha_trasplante": null,
        "mesa_id": null,
        "codigo": "3f9c1a2e-4b7d-4e1a-9c3f-1a2e4b7d4e1a",
        "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
        "created_at": "2026-06-04T22:00:00.000Z",
        "updated_at": "2026-06-04T22:00:00.000Z"
      }
    ]
  }
}
```

Notas:

- Se crea una sola siembra.
- Se crean tantas bandejas como indique la suma de `cantidad` de cada grupo.
- Todas las bandejas nacen en `estado: "cooling_period"`, no `en_nursery`.
- La operacion es transaccional: si falla una parte, no se guarda nada.
- Se registra auditoria con accion `siembra_created`.

Errores comunes:

- `400 BAD_REQUEST`: body invalido.
- `400 TENANT_REQUIRED`: falta tenant.
- `403 AUTH_FORBIDDEN`: rol insuficiente.
- `404 NOT_FOUND`: establecimiento o lote no encontrado.
- `422 LOTE_TIPO_INCORRECTO`: lote de semilla/sustrato con tipo incorrecto.
- `422 LOTE_ESTABLECIMIENTO_MISMATCH`: lote de semilla/sustrato pertenece a otro establecimiento distinto al de la siembra.

Ejemplo `422 LOTE_TIPO_INCORRECTO`:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 422,
  "error": {
    "code": "LOTE_TIPO_INCORRECTO",
    "message": "lote_semilla_id 'c2534647-5f8f-4542-8109-39c106ec7b17' debe ser tipo semilla"
  },
  "timestamp": "2026-06-04T22:00:00.000Z",
  "path": "/siembras"
}
```

Ejemplo `422 LOTE_ESTABLECIMIENTO_MISMATCH`:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 422,
  "error": {
    "code": "LOTE_ESTABLECIMIENTO_MISMATCH",
    "message": "lote_semilla_id 'f5c43121-22b4-43e8-9a85-e4f4bbcf97bb' no pertenece al establecimiento de la siembra"
  },
  "timestamp": "2026-06-04T22:00:00.000Z",
  "path": "/siembras"
}
```

### 10.3. Obtener siembra por ID

```http
GET /siembras/:id
```

Roles:

- Cualquier usuario autenticado.

Path params:

| Param | Tipo | Requerido | Descripcion |
| --- | --- | --- | --- |
| `id` | uuid | Si | ID de la siembra |

Ejemplo:

```http
GET /siembras/b6a87174-056c-4d2a-b1fd-46a93d7a9763
```

Respuesta `200`:

```json
{
  "ok": true,
  "data": {
    "id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
    "tenant_id": "00000000-0000-0000-0000-000000000001",
    "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
    "fecha": "2026-06-04",
    "observaciones": "Siembra generada desde frontend",
    "usuario_id": "e4560fcf-423c-4ebb-adc1-4d4259dadefe",
    "created_at": "2026-06-04T22:00:00.000Z",
    "updated_at": "2026-06-04T22:00:00.000Z",
    "deleted_at": null,
    "bandejas": []
  }
}
```

Notas:

- Devuelve la siembra con sus bandejas.
- Las bandejas pueden incluir `lote_semilla` y `lote_sustrato` con `id`, `numero_lote` y `tipo`.

Errores comunes:

- `404 SIEMBRA_NOT_FOUND`: no existe o esta fuera del tenant.
- `401 AUTH_INVALID`: token invalido o ausente.

### 10.4. Editar siembra (bache)

```http
PATCH /siembras/:id
```

Roles: `supervisor`, `admin_global`.

Body: ver `UpdateSiembraDto`. Ejemplo:

```json
{
  "fecha": "2026-09-03",
  "lote_semilla_id": "0d0f7a52-6f0a-4a55-9b37-0f4b8f3b7c11",
  "cantidad": 110
}
```

Respuesta `200`: la siembra completa con sus `bandejas`, igual que `GET /siembras/:id` (antes no traia `bandejas`). Usarla para refrescar la pantalla sin otro request.

Que se puede editar:

| Campo | Bache sin trasplantadas ni descartadas | Bache con trasplantadas o descartadas |
| --- | --- | --- |
| `observaciones` | Si | Si |
| `cantidad` | Si | Si, mientras quede alguna sin trasplantar |
| `fecha`, `fecha_entrada_nursery` | Si | No, `409` |
| lotes | Si | No, `409` |

Reenviar un campo con el mismo valor que ya tenia no cuenta como cambio y no da error. Todo el body se aplica junto: si algo se rechaza, no cambia nada.

Fechas:

- Tiene que cumplirse: siembra <= entrada a nursery <= primera aplicacion quimica, y ninguna puede ser futura. "Hoy" es el dia en Australia/Sydney.
- `fecha_entrada_nursery` solo se corrige si las bandejas ya entraron. Si estan en `cooling_period`, la fecha se informa en `POST /siembras/:id/ingresar-nursery`.

Lotes: valen las mismas reglas que al crear. Las aplicaciones quimicas ya registradas pasan a mostrar el producto y los lotes corregidos. El stock de quimicos no cambia.

Bajar `cantidad`:

- El backend elige que bandejas quitar: primero las que tienen menos aplicaciones.
- Las aplicaciones ya registradas conservan su cantidad de bandejas original.

Subir `cantidad`:

- Las bandejas nuevas copian los lotes, el estado y la entrada a nursery de las demas.
- Heredan las aplicaciones que recibieron **todas** las demas. Esas aplicaciones van a mostrar mas bandejas.
- Heredan la carencia mas larga del bache. Si despues se carga o edita una aplicacion sobre ellas, la carencia se recalcula solo con las aplicaciones de cada bandeja.

Errores comunes:

- `400 BAD_REQUEST`: formato invalido, `cantidad` 0 o campo no editable. Para dejar el bache en 0 usar `DELETE`.
- `403 AUTH_FORBIDDEN`, `404 SIEMBRA_NOT_FOUND`.
- `409 SIEMBRA_HAS_TRASPLANTADAS` / `SIEMBRA_HAS_DESCARTADAS`: se quiso cambiar fechas o lotes de un bache parcial. `details` trae `{ trasplantadas, descartadas }`.
- `409 SIEMBRA_BANDEJAS_MIXTAS`: el bache se cargo con mas de una combinacion de lotes.
- `409 SIEMBRA_SIN_BANDEJAS_DISPONIBLES`.
- `422 SIEMBRA_FECHA_INVALIDA` / `SIEMBRA_FECHA_ENTRADA_INVALIDA`: `message` dice que fecha choca con cual.
- `404 NOT_FOUND`, `422 LOTE_TIPO_INCORRECTO`, `LOTE_ESTABLECIMIENTO_MISMATCH`, `LOTE_CONSUMIDO`, `LOTE_INACTIVO`: el lote nuevo no se puede usar.

### 10.5. Eliminar siembra (bache)

```http
DELETE /siembras/:id
```

Rol: `admin_global`. Sin body.

- Si no se trasplanto ni descarto nada, elimina el bache entero.
- **Si es parcial, elimina solo las bandejas que quedan sin trasplantar.** La siembra sigue existiendo con las trasplantadas y descartadas. Antes este caso respondia `409`.
- Si no queda ninguna sin trasplantar, responde `409` y no cambia nada.

Respuesta `200`:

```json
{
  "ok": true,
  "data": {
    "deleted": false,
    "bandejas_eliminadas": 33,
    "bandejas_conservadas": 84
  }
}
```

`deleted` es `true` solo cuando se elimino el bache entero; en ese caso `GET /siembras/:id` pasa a dar `404`.

Las aplicaciones quimicas quedan en el historial. En `targets.seedings[].trays[]` cada bandeja trae ahora `eliminada: boolean`. **Al editar una aplicacion, no reenviar las bandejas con `eliminada: true`:** el backend responde `422`.

Errores comunes:

- `403 AUTH_FORBIDDEN`: no es `admin_global`.
- `404 SIEMBRA_NOT_FOUND`.
- `409 SIEMBRA_HAS_TRASPLANTADAS` / `SIEMBRA_HAS_DESCARTADAS`: no queda nada para eliminar.

### 10.6. Ingresar bandejas a nursery

```http
POST /siembras/:id/ingresar-nursery
```

Roles:

- `operario`
- `supervisor`
- `admin_global`

Path params:

| Param | Tipo | Requerido | Descripcion |
| --- | --- | --- | --- |
| `id` | uuid | Si | ID de la siembra |

Body: **opcional**.

```ts
type IngresarNurseryDto = {
  fecha_entrada?: string; // "YYYY-MM-DD" (dia calendario, sin hora)
};
```

| Campo | Tipo | Requerido | Descripcion |
| --- | --- | --- | --- |
| `fecha_entrada` | string `YYYY-MM-DD` | No | Dia real en que las bandejas entraron a nursery. Si se omite, se usa el momento de la llamada |

Formas validas de request: sin body, `{}`, o `{ "fecha_entrada": "2026-07-20" }`.

Ejemplo sin fecha (comportamiento historico):

```http
POST /siembras/b6a87174-056c-4d2a-b1fd-46a93d7a9763/ingresar-nursery
```

Ejemplo con fecha retroactiva:

```http
POST /siembras/b6a87174-056c-4d2a-b1fd-46a93d7a9763/ingresar-nursery
Content-Type: application/json

{
  "fecha_entrada": "2026-07-20"
}
```

Respuesta `201` (es un `POST` sin `@HttpCode`, asi que Nest responde `201`, no `200`; verificado contra dev):

```json
{
  "ok": true,
  "data": {
    "id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
    "tenant_id": "00000000-0000-0000-0000-000000000001",
    "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
    "fecha": "2026-06-04",
    "observaciones": "Siembra generada desde frontend",
    "usuario_id": "e4560fcf-423c-4ebb-adc1-4d4259dadefe",
    "created_at": "2026-06-04T22:00:00.000Z",
    "updated_at": "2026-06-04T22:00:00.000Z",
    "deleted_at": null,
    "bandejas": [
      {
        "id": "b8f0ca94-e4da-4b43-83f4-0916990c14d2",
        "siembra_id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
        "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
        "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
        "estado": "en_nursery",
        "fecha_entrada_nursery": "2026-06-05T10:00:00.000Z",
        "fecha_trasplante": null,
        "mesa_id": null,
        "codigo": "3f9c1a2e-4b7d-4e1a-9c3f-1a2e4b7d4e1a",
        "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
        "created_at": "2026-06-04T22:00:00.000Z",
        "updated_at": "2026-06-05T10:00:00.000Z"
      }
    ]
  }
}
```

Notas:

- Transiciona **todas** las bandejas de la siembra que esten en `cooling_period` a `en_nursery` en una sola operacion (accion en bloque, no bandeja por bandeja).
- Bandejas ya en `en_nursery` o `trasplantada` no se ven afectadas por una segunda llamada. Para corregir la fecha de las que ya entraron, usar `PATCH /siembras/:id` con `fecha_entrada_nursery`.
- Todas las bandejas movidas en una misma llamada reciben exactamente el mismo `fecha_entrada_nursery`.
- Devuelve la siembra completa con sus bandejas actualizadas (mismo shape que `GET /siembras/:id`). Ningun campo de lectura cambia.
- Se registra auditoria con accion `siembra_ingreso_nursery`. La fecha informada viaja en el log estructurado (`admin_audit`); en la fila de `audit_logs` el campo `extra` queda `null` por una limitacion preexistente del redactor de auditoria, comun a todas las acciones admin del proyecto.

Valor que queda en `fecha_entrada_nursery`:

| Caso | Valor persistido |
| --- | --- |
| Sin `fecha_entrada` | Instante real de la llamada (comportamiento historico, sin cambios) |
| `fecha_entrada` igual a hoy | Instante real de la llamada |
| `fecha_entrada` anterior a hoy | `<fecha_entrada>T12:00:00.000Z` |

El anclaje al mediodia UTC existe para que el dia calendario se lea igual en cualquier huso de America. El frontend **no** debe reinterpretar el valor: para mostrar el dia alcanza con formatear el timestamp recibido.

Validaciones de `fecha_entrada`:

- Formato exacto `YYYY-MM-DD`. Un timestamp completo (`"2026-07-20T10:00:00Z"`) o cualquier otro formato responde `400`.
- El body se valida con whitelist estricta: un campo desconocido (por ejemplo `fecha` en lugar de `fecha_entrada`) responde `400`.
- No puede ser posterior a hoy.
- No puede ser anterior a la `fecha` de la siembra. Igual a la fecha de siembra **si** es valido.
- Debe existir en el calendario (`2026-02-31` se rechaza).

Recomendaciones para el frontend:

- Limitar el selector de fecha al rango `[siembra.fecha, hoy]`; fuera de ese rango el backend responde `422`.
- Si se deriva el dia desde un `Date` del navegador, usar `getFullYear`/`getMonth`/`getDate` (locales). `toISOString()` convierte a UTC y puede devolver el dia anterior en husos negativos.
- Si el usuario no toca el selector, lo mas simple es **omitir** el campo en lugar de mandar la fecha de hoy; el resultado es equivalente.

Errores comunes:

- `400`: `fecha_entrada` con formato invalido, o campo desconocido en el body.
- `404 SIEMBRA_NOT_FOUND`: siembra inexistente o fuera del tenant.
- `422 SIEMBRA_FECHA_ENTRADA_INVALIDA`: fecha futura, anterior a la siembra, o inexistente en el calendario. Ninguna bandeja se modifica.
- `422 SIEMBRA_SIN_BANDEJAS_EN_COOLING`: no hay bandejas en `cooling_period` para transicionar (ya se ingreso antes, o la siembra ya esta en `en_nursery`/`trasplantada`).
- `403 AUTH_FORBIDDEN`: rol insuficiente.

Ejemplo `422 SIEMBRA_FECHA_ENTRADA_INVALIDA`:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 422,
  "error": {
    "code": "SIEMBRA_FECHA_ENTRADA_INVALIDA",
    "message": "La fecha de entrada no puede ser posterior a hoy (2026-07-29)"
  },
  "timestamp": "2026-07-29T10:00:00.000Z",
  "path": "/siembras/b6a87174-056c-4d2a-b1fd-46a93d7a9763/ingresar-nursery"
}
```

Ejemplo `422 SIEMBRA_SIN_BANDEJAS_EN_COOLING`:

```json
{
  "ok": false,
  "requestId": "uuid",
  "statusCode": 422,
  "error": {
    "code": "SIEMBRA_SIN_BANDEJAS_EN_COOLING",
    "message": "La siembra no tiene bandejas en cooling_period para ingresar a nursery"
  },
  "timestamp": "2026-06-05T10:00:00.000Z",
  "path": "/siembras/b6a87174-056c-4d2a-b1fd-46a93d7a9763/ingresar-nursery"
}
```

## 11. Endpoints de bandejas

### 11.1. Listar bandejas

```http
GET /bandejas
```

Roles:

- Cualquier usuario autenticado.

Headers:

```http
Authorization: Bearer <access_token>
x-tenant-id: <tenant_id>
```

Query params:

| Param | Tipo | Requerido | Default | Descripcion |
| --- | --- | --- | --- | --- |
| `page` | number | No | `1` | Pagina actual |
| `limit` | number | No | `20` | Cantidad por pagina, maximo `200` |
| `establecimiento_id` | uuid | No | - | Filtra por establecimiento |
| `siembra_id` | uuid | No | - | Filtra por siembra |
| `lote_semilla_id` | uuid | No | - | Filtra por lote de semilla |
| `producto_ids` | uuid[] | No | - | Filtra por uno o varios productos, separados por coma |
| `estado` | string | No | `en_nursery` | `cooling_period`, `en_nursery` o `trasplantada` |
| `sortBy` | string | No | `created_at` | `fecha_entrada_nursery` o `created_at` |
| `sortOrder` | string | No | `DESC` | `ASC` o `DESC` |

Ejemplo:

```http
GET /bandejas?page=1&limit=20&estado=en_nursery&sortBy=created_at&sortOrder=DESC
```

Respuesta `200`:

```json
{
  "ok": true,
  "data": [
    {
      "id": "b8f0ca94-e4da-4b43-83f4-0916990c14d2",
      "tenant_id": "00000000-0000-0000-0000-000000000001",
      "siembra_id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
      "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
      "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
      "estado": "en_nursery",
      "fecha_entrada_nursery": "2026-06-04T22:00:00.000Z",
      "fecha_trasplante": null,
      "mesa_id": null,
      "codigo": "3f9c1a2e-4b7d-4e1a-9c3f-1a2e4b7d4e1a",
      "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
      "created_at": "2026-06-04T22:00:00.000Z",
      "updated_at": "2026-06-04T22:00:00.000Z",
      "deleted_at": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

Importante:

- Si no se envia `estado`, solo devuelve bandejas `en_nursery`.
- Las bandejas recien creadas estan en `cooling_period` y no apareceran en el listado por default; hay que pedir `estado=cooling_period` explicitamente.
- Para mostrar todas por separado, frontend debe hacer filtros por estado o permitir selector de estado.

Errores comunes:

- `400 BAD_REQUEST`: query invalida.
- `400 TENANT_REQUIRED`: falta tenant.
- `401 AUTH_INVALID`: token invalido o ausente.

### 11.2. Obtener bandeja por ID

```http
GET /bandejas/:id
```

Roles:

- Cualquier usuario autenticado.

Path params:

| Param | Tipo | Requerido | Descripcion |
| --- | --- | --- | --- |
| `id` | uuid | Si | ID de la bandeja |

Ejemplo:

```http
GET /bandejas/b8f0ca94-e4da-4b43-83f4-0916990c14d2
```

Respuesta `200`:

```json
{
  "ok": true,
  "data": {
    "id": "b8f0ca94-e4da-4b43-83f4-0916990c14d2",
    "tenant_id": "00000000-0000-0000-0000-000000000001",
    "siembra_id": "b6a87174-056c-4d2a-b1fd-46a93d7a9763",
    "lote_semilla_id": "f5c43121-22b4-43e8-9a85-e4f4bbcf97bb",
    "lote_sustrato_id": "c2534647-5f8f-4542-8109-39c106ec7b17",
    "estado": "en_nursery",
    "fecha_entrada_nursery": "2026-06-04T22:00:00.000Z",
    "fecha_trasplante": null,
    "mesa_id": null,
    "codigo": "3f9c1a2e-4b7d-4e1a-9c3f-1a2e4b7d4e1a",
    "establecimiento_id": "1e4a93fd-8f72-4c13-b5c5-2c29bb0b5731",
    "created_at": "2026-06-04T22:00:00.000Z",
    "updated_at": "2026-06-04T22:00:00.000Z",
    "deleted_at": null
  }
}
```

Errores comunes:

- `404 BANDEJA_NOT_FOUND`: no existe o esta fuera del tenant.
- `401 AUTH_INVALID`: token invalido o ausente.

## 12. Flujos recomendados para frontend

### Flujo de alta de siembra

1. Cargar establecimientos disponibles.
2. Cargar lotes activos de tipo `semilla`.
3. Cargar lotes activos de tipo `sustrato`.
4. El usuario selecciona establecimiento, fecha, lotes y cantidad de bandejas.
5. Validar que `cantidad >= 1`.
6. Enviar `POST /siembras`.
7. Si responde `201`, guardar `data.id` y mostrar detalle con bandejas generadas (quedan en `cooling_period`).
8. Si responde `422 LOTE_TIPO_INCORRECTO`, revisar que el selector de semilla solo use lotes `semilla` y el de sustrato solo use lotes `sustrato`.
9. Si responde `422 LOTE_ESTABLECIMIENTO_MISMATCH`, revisar que los lotes seleccionados pertenezcan al mismo establecimiento elegido para la siembra (o no tengan establecimiento asignado).

### Flujo de ingreso a nursery

1. Mostrar la siembra con sus bandejas en `cooling_period` (via `GET /siembras/:id` o `GET /bandejas?siembra_id=...&estado=cooling_period`).
2. El usuario confirma el ingreso a nursery para toda la siembra.
3. Enviar `POST /siembras/:id/ingresar-nursery` (sin body, o con `{ "fecha_entrada": "YYYY-MM-DD" }` si el ingreso ocurrio dias atras).
4. Si responde `201`, refrescar la siembra: todas las bandejas que estaban en `cooling_period` ahora estan `en_nursery` con `fecha_entrada_nursery` seteada.
5. Si responde `422 SIEMBRA_SIN_BANDEJAS_EN_COOLING`, informar que no hay bandejas pendientes de ingresar (ya se hizo antes).

### Flujo de listado de siembras

1. Enviar `GET /siembras?page=1&limit=10`.
2. Aplicar filtros por establecimiento y rango de fechas si corresponde.
3. Usar `meta.total`, `meta.page` y `meta.limit` para paginacion.
4. Al seleccionar una siembra, abrir detalle con `GET /siembras/:id`.

### Flujo de detalle de siembra

1. Cargar `GET /siembras/:id`.
2. Mostrar datos de la siembra.
3. Mostrar `bandejas` en tabla.
4. Usar `lote_semilla.numero_lote` y `lote_sustrato.numero_lote` si vienen en la respuesta.
5. Para detalle completo de una bandeja, usar `GET /bandejas/:id`.

### Flujo de edicion de siembra

1. Cargar `GET /siembras/:id` y contar las bandejas `cooling_period` y `en_nursery`: ese es el valor inicial de `cantidad`.
2. Si hay bandejas `trasplantada` o `descartada`, deshabilitar fechas y lotes.
3. Enviar `PATCH /siembras/:id` solo con los campos que cambiaron.
4. Refrescar con la respuesta. Ante un error, mostrar `error.message`.

### Flujo de eliminacion de siembra

1. Pedir confirmacion diciendo que se va a eliminar. Bache entero: "Se eliminan las 117 bandejas". Parcial: "Se eliminan las 33 bandejas que quedan en nursery; las 84 trasplantadas se conservan".
2. Enviar `DELETE /siembras/:id`.
3. Si `deleted` es `true`, volver al listado. Si es `false`, refrescar el detalle.

### Flujo de listado de bandejas

1. Enviar `GET /bandejas?estado=en_nursery`.
2. Permitir filtros por establecimiento, siembra y lote de semilla.
3. Si se quiere ver bandejas trasplantadas, enviar `estado=trasplantada`.
4. Usar `meta` para paginacion.

## 13. Consideraciones de UI/UX

- Mostrar crear siembra solo para `operario`, `supervisor` o `admin_global`.
- Mostrar boton "ingresar a nursery" solo para `operario`, `supervisor` o `admin_global`, y solo cuando la siembra tenga bandejas en `cooling_period`.
- Mostrar editar siembra solo para `supervisor` o `admin_global`.
- Mostrar eliminar siembra solo para `admin_global`.
- En formulario de siembra, separar claramente lote de semilla y lote de sustrato.
- El selector de semilla debe consultar/mostrar solo lotes `tipo=semilla`.
- El selector de sustrato debe consultar/mostrar solo lotes `tipo=sustrato`.
- En bandejas, `estado` no tiene default: sin filtro vienen todas menos las `descartada`. Para la pantalla de nursery hay que mandar `estado=en_nursery` explicito (ver "BREAKING: `estado` ya no tiene default `en_nursery`").
- En el detalle de siembra, mostrar visualmente el estado de las bandejas (`cooling_period` / `en_nursery` / `trasplantada`) para que el operario sepa cuando puede ingresar a nursery o trasplantar.
- Mostrar mensajes especificos para `LOTE_TIPO_INCORRECTO`, `LOTE_ESTABLECIMIENTO_MISMATCH`, `SIEMBRA_HAS_TRASPLANTADAS`, `SIEMBRA_BANDEJAS_MIXTAS` y `SIEMBRA_SIN_BANDEJAS_EN_COOLING`.
- Despues de crear una siembra, usar la respuesta para capturar los IDs de bandejas sin hacer otro request inmediato.

## 14. Ejemplos con fetch

### Cliente base

```ts
const baseUrl = "http://localhost:3000";

async function apiFetch(path: string, options: RequestInit = {}) {
  const token = localStorage.getItem("access_token");
  const tenantId = localStorage.getItem("tenant_id");

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { "x-tenant-id": tenantId } : {}),
      ...(options.headers ?? {})
    }
  });

  const json = await res.json();

  if (!res.ok) {
    throw json;
  }

  return json;
}
```

### Listar siembras

```ts
const response = await apiFetch(
  "/siembras?page=1&limit=10&sortBy=created_at&sortOrder=DESC"
);

const siembras = response.data;
const meta = response.meta;
```

### Crear siembra

```ts
const response = await apiFetch("/siembras", {
  method: "POST",
  body: JSON.stringify({
    establecimiento_id: establecimientoId,
    fecha: "2026-06-04",
    observaciones: "Siembra generada desde frontend",
    bandejas: [
      {
        lote_semilla_id: loteSemillaId,
        lote_sustrato_id: loteSustratoId,
        cantidad: 10
      }
    ]
  })
});

const siembra = response.data;
const bandejasGeneradas = response.data.bandejas;
```

### Obtener siembra

```ts
const response = await apiFetch(`/siembras/${siembraId}`);
const siembraConBandejas = response.data;
```

### Editar siembra

```ts
const response = await apiFetch(`/siembras/${siembraId}`, {
  method: "PATCH",
  body: JSON.stringify({
    fecha: "2026-09-03",
    cantidad: 110
  })
});

const siembraActualizada = response.data;
```

### Eliminar siembra

```ts
const { data } = await apiFetch(`/siembras/${siembraId}`, {
  method: "DELETE"
});
// data.deleted === false: era parcial, quedaron data.bandejas_conservadas
```

### Ingresar bandejas a nursery

```ts
const response = await apiFetch(`/siembras/${siembraId}/ingresar-nursery`, {
  method: "POST"
});

const siembraActualizada = response.data;
```

### Listar bandejas

```ts
const response = await apiFetch(
  "/bandejas?page=1&limit=20&estado=en_nursery&sortBy=created_at&sortOrder=DESC"
);

const bandejas = response.data;
const meta = response.meta;
```

### Obtener bandeja

```ts
const response = await apiFetch(`/bandejas/${bandejaId}`);
const bandeja = response.data;
```

## 15. Checklist para integracion frontend

- Login guarda `access_token`.
- Si se usa tenant por header, frontend guarda y envia `tenant_id`.
- Se hace login de nuevo despues de cambios de roles.
- Los listados leen `data` y `meta`.
- Los errores leen `error.code` y `error.message`.
- Crear siembra valida `establecimiento_id`.
- Crear siembra valida que haya al menos un grupo de bandejas.
- Cada grupo valida `lote_semilla_id`, `lote_sustrato_id` y `cantidad >= 1`.
- El selector de semilla solo permite lotes `semilla`.
- El selector de sustrato solo permite lotes `sustrato`.
- `fecha` se envia como `YYYY-MM-DD`.
- PATCH de siembra envia solo los campos que cambiaron.
- La confirmacion de borrado distingue bache entero de bache parcial.
- Al editar una aplicacion no se reenvian bandejas con `eliminada: true`.
- La UI maneja `LOTE_TIPO_INCORRECTO`.
- La UI maneja `LOTE_ESTABLECIMIENTO_MISMATCH`.
- La UI maneja `SIEMBRA_HAS_TRASPLANTADAS`.
- La UI maneja `SIEMBRA_SIN_BANDEJAS_EN_COOLING`.
- En listado de bandejas, enviar `estado` explicitamente si no se quiere usar el default `en_nursery` (incluye `cooling_period`).
- La UI distingue bandejas `cooling_period` de `en_nursery` y solo permite trasplante o aplicaciones de nursery sobre bandejas `en_nursery`.
- Crear siembra se muestra solo para `operario`, `supervisor` o `admin_global`.
- Ingresar a nursery se muestra solo para `operario`, `supervisor` o `admin_global`.
- Editar siembra se muestra solo para `supervisor` o `admin_global`.
- Eliminar siembra se muestra solo para `admin_global`.

