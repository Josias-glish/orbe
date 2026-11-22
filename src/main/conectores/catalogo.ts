import type { FichaConectorInventario } from '../../shared/capacidades'
import type { FichaConector, IdConector } from '../../shared/conectores'

/**
 * Catálogo de conectores (borrador v2, D16 y D17). Una sola lista: de aquí salen Ajustes → Conectores, el inventario
 * del Cerebro y la herramienta `guia_conector`.
 *
 * Visibilidad (decisión del usuario, 22-nov-2026): Composio y Gmail siempre; Instagram/Meta y Supabase solo con el
 * interruptor «Modo desarrollador». Visión ya no es un conector: su clave se configura en el apartado de Visión.
 * Ocultar un conector no borra nada del cofre ni lo desconecta: sus herramientas siguen funcionando igual.
 */
const FICHAS: readonly FichaConector[] = [
  {
    id: 'composio',
    nombre: 'Composio',
    descripcion: 'Cientos de apps (Calendar, Drive, Notion…) con un solo conector. Cada app la conectas tú en tu navegador.',
    visibilidad: 'siempre',
    secretos: ['composio.clave'],
    guia: {
      url: 'https://dashboard.composio.dev',
      pasos: [
        'Abre el panel de Composio (dashboard.composio.dev) e inicia sesión o crea una cuenta.',
        'En la barra lateral entra en «AI Clients» (en algunas cuentas aparece como «For You» → «Sessions & API Key»).',
        'Copia la clave de consumidor: empieza por «ck_». La clave de proyecto («ak_») no sirve para Orbe.',
        'Guárdala en Ajustes → Conectores → Composio; Orbe la cifra en tu PC. No la pegues en el chat.',
        'Después pide en el chat la app que quieras (por ejemplo «conecta Google Calendar»): Orbe te da un enlace para autorizarla en tu navegador.'
      ]
    }
  },
  {
    id: 'gmail',
    nombre: 'Gmail',
    descripcion: 'Leer tu correo y crear borradores. Orbe no puede enviar correos.',
    visibilidad: 'siempre',
    secretos: ['gmail.refresh'],
    guia: {
      url: 'https://console.developers.google.com/auth/clients',
      pasos: [
        'En Google Cloud Console crea (o elige) un proyecto y activa la API de Gmail: console.cloud.google.com/apis/enableflow;apiid=gmail.googleapis.com.',
        'Google Auth platform → Branding → «Get started»: nombre de la app y tu correo. En «Audience» elige «External» y añade tu cuenta como usuario de prueba.',
        'En «Data Access» añade solo dos permisos: gmail.readonly (leer) y gmail.compose (borradores). No añadas gmail.send.',
        'Google Auth platform → Clients → «Create client» → tipo «Desktop app» (aplicación de escritorio) → «Create».',
        'Descarga el JSON del cliente y guárdalo como google-cliente.json en la carpeta de datos de Orbe (%APPDATA%\\orbe\\google-cliente.json). Reinicia Orbe.',
        'Ajustes → Conectores → Gmail → «Conectar»: elige tu cuenta en el navegador y acepta los dos permisos. No hay clave que pegar: Orbe guarda el permiso cifrado en tu PC.'
      ]
    }
  },
  {
    id: 'instagram',
    nombre: 'Instagram / Meta',
    descripcion: 'Perfil, publicaciones, comentarios y métricas de morfy y de tu marca personal (solo lectura).',
    visibilidad: 'desarrollador',
    secretos: ['ig.morfy', 'ig.personal', 'ig.app_secret'],
    guia: {
      url: 'https://developers.facebook.com/apps',
      pasos: [
        'Entra en Meta for Developers → «Mis apps» y abre tu app (o crea una de tipo empresa).',
        'Añade el producto Instagram: API con inicio de sesión de Instagram o con inicio de sesión de Facebook.',
        'Permisos para las métricas: con inicio de sesión de Instagram, instagram_business_basic e instagram_business_manage_insights; con inicio de sesión de Facebook (token «EAA…»), instagram_basic, instagram_manage_insights y pages_read_engagement. Sin instagram_manage_insights las métricas fallan (error 10).',
        'Genera el token iniciando sesión con la cuenta de morfy; si tu marca personal tiene su propia cuenta profesional, genera otro con ella.',
        'Copia la clave secreta de la app desde la configuración de la API de Instagram de tu app.',
        'Guárdalos en Ajustes → Conectores → Instagram / Meta (con el Modo desarrollador activado); Orbe los cifra en tu PC y renueva el token solo a los 30 días.'
      ]
    }
  },
  {
    id: 'supabase',
    nombre: 'Supabase',
    descripcion: 'Base de datos y almacenamiento de tu proyecto de Supabase.',
    visibilidad: 'desarrollador',
    secretos: ['supabase.secret'],
    guia: {
      url: 'https://supabase.com/dashboard/project/_/settings/api-keys',
      pasos: [
        'Abre el panel de Supabase y elige tu proyecto: el enlace lleva a Settings → API Keys.',
        'En «Secret keys» crea una clave nueva o copia una existente: empieza por «sb_secret_». La «publishable» no sirve.',
        'Guárdala en Ajustes → Conectores → Supabase (con el Modo desarrollador activado); Orbe la cifra en tu PC.',
        'Esa clave da acceso total a tu proyecto: nunca la pegues en el chat ni en el código.'
      ]
    }
  }
]

/**
 * De dónde salen los enlaces y los pasos de cada guía (comprobado el 22-nov-2026). `verificado: false` marca lo que
 * la documentación oficial no confirma del todo.
 */
export const FUENTES_GUIA: Readonly<Record<IdConector, { fuentes: string[]; verificado: boolean; nota?: string }>> = {
  composio: {
    fuentes: ['https://docs.composio.dev/docs/composio-connect.md', 'https://docs.composio.dev/kb/guide/dashboard-for-you-navigation.md'],
    verificado: false,
    nota: 'La documentación dice «AI Clients» y la guía del panel «Sessions & API Key»: el nombre exacto del menú no está verificado.'
  },
  gmail: { fuentes: ['https://developers.google.com/workspace/gmail/api/quickstart/nodejs'], verificado: true },
  instagram: {
    fuentes: ['https://developers.facebook.com/docs/instagram-platform/insights'],
    verificado: true,
    nota: 'La ruta exacta de la clave secreta de la app en el panel de Meta no está verificada.'
  },
  supabase: { fuentes: ['https://supabase.com/docs/guides/api/api-keys'], verificado: true }
}

/** Los secretos que, guardados, cuentan como «configurado» (la clave secreta de la app de Meta es un extra). */
const PRINCIPALES: Readonly<Record<IdConector, readonly string[]>> = {
  composio: ['composio.clave'],
  gmail: ['gmail.refresh'],
  instagram: ['ig.morfy', 'ig.personal'],
  supabase: ['supabase.secret']
}

/** Copia profunda: quien la reciba puede tocarla sin cambiar el catálogo. */
export function fichasConectores(): FichaConector[] {
  return FICHAS.map((f) => ({ ...f, secretos: [...f.secretos], guia: { url: f.guia.url, pasos: [...f.guia.pasos] } }))
}

export function fichaConector(id: unknown): FichaConector | undefined {
  return fichasConectores().find((f) => f.id === id)
}

export function esVisible(ficha: Pick<FichaConector, 'visibilidad'>, desarrollador: boolean): boolean {
  return ficha.visibilidad === 'siempre' || desarrollador
}

export function estaConfigurado(id: IdConector, guardado: (clave: string) => boolean): boolean {
  return PRINCIPALES[id].some((c) => guardado(c))
}

/** Lo que el catálogo necesita saber del resto de Orbe; se inyecta al arrancar (`fijarFuenteCatalogo`). */
export interface FuenteCatalogo {
  /** Si hay algo guardado en el cofre con esa clave (nunca el valor). */
  guardado(clave: string): boolean
  desarrollador(): boolean
}

const FUENTE_VACIA: FuenteCatalogo = { guardado: () => false, desarrollador: () => false }
let fuente: FuenteCatalogo = FUENTE_VACIA

export function fijarFuenteCatalogo(nueva: FuenteCatalogo | null): void {
  fuente = nueva ?? FUENTE_VACIA
}

export function fuenteCatalogo(): FuenteCatalogo {
  return fuente
}

/** Para el inventario (B3): qué conectores hay, si se ven y si están configurados. Nunca valores. */
export function conectoresInventario(f: FuenteCatalogo = fuente): FichaConectorInventario[] {
  const desarrollador = f.desarrollador()
  return FICHAS.map((ficha) => {
    let configurado = false
    try {
      configurado = estaConfigurado(ficha.id, (c) => f.guardado(c))
    } catch {
      // cofre ilegible: cuenta como sin configurar
    }
    return { id: ficha.id, nombre: ficha.nombre, visible: esVisible(ficha, desarrollador), configurado }
  })
}
