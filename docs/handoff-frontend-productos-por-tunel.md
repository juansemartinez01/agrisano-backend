# Productos permitidos por túnel

Cada túnel puede tener configurado **ninguno, uno o varios** productos. Al trasplantar, el front usa esa lista para ofrecer solo las bandejas que corresponden.

- Lista vacía = el túnel acepta **cualquier** producto. Los túneles actuales arrancan así.
- El backend **no bloquea** el trasplante: si se manda una bandeja de otro producto, se trasplanta igual. El filtro es del front.

## 1. Leer la configuración

`GET /tuneles`, `GET /tuneles/:id`, `GET /admin/tuneles` y las respuestas de `POST` y `PATCH` suman `productos`, siempre presente y ordenado por nombre:

```json
{
  "id": "9e314fed-4062-4563-913f-a66f2fbb422e",
  "nombre": "Tunnel 5",
  "capacidad_maxima": 122,
  "activo": true,
  "productos": [
    { "id": "0b6f3c1e-6a55-4a51-9d0e-6f1f3f0f7c11", "nombre": "Choy Sum", "activo": true }
  ]
}
```

(se omiten los demás campos del túnel, que no cambian)

## 2. Configurar

Roles: `supervisor`, `admin_global`. Campo opcional `producto_ids` en `POST /tuneles` y `PATCH /tuneles/:id`:

| Se envía en el PATCH | Resultado |
| --- | --- |
| `{ "producto_ids": ["id1", "id2"] }` | Quedan exactamente esos (reemplaza la lista, no agrega) |
| `{ "producto_ids": [] }` | Acepta cualquier producto |
| sin `producto_ids` | No cambia |

Los repetidos se ignoran. Opciones del selector: `GET /productos?activo=true`.

| HTTP | Code | Cuándo |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `producto_ids` es `null`, no es una lista o tiene un UUID inválido |
| 403 | `AUTH_FORBIDDEN` | Rol sin permiso |
| 404 | `PRODUCTO_NOT_FOUND` | Algún producto no existe; los ids vienen en `error.details.ids`. No se guarda nada |

## 3. Filtrar las bandejas al trasplantar

`GET /bandejas` suma el filtro `producto_ids` (uno o varios, separados por coma):

```http
GET /bandejas?estado=en_nursery&establecimiento_id=<id>&producto_ids=<id1>,<id2>&limit=200
```

```ts
const { data: tunel } = await apiFetch(`/tuneles/${mesa.tunel_id}`);
const params = new URLSearchParams({ estado: "en_nursery", limit: "200" });
if (tunel.productos.length) {
  params.set("producto_ids", tunel.productos.map((p) => p.id).join(","));
}
const bandejas = await apiFetch(`/bandejas?${params}`);
```

Si el túnel no tiene productos, **no mandar** el parámetro: `producto_ids=` vacío responde `400`.

## 4. Otros cambios

- `DELETE /productos/:id` responde `409 PRODUCTO_REFERENCED` si el producto está configurado en algún túnel. Primero hay que sacarlo del túnel.
- `PATCH /tuneles/:id` ahora devuelve el túnel completo. Antes omitía de la respuesta los campos que no se habían enviado.
