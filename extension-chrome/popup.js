// La ventanita: dice si Orbe está conectado y empareja con el código que enseña Orbe en Ajustes.
const $ = (id) => document.getElementById(id)
const pedir = (m) => chrome.runtime.sendMessage(m)

async function pintar() {
  const e = await pedir({ tipo: 'estado' })
  const estado = $('estado')
  estado.classList.toggle('ok', !!e.conectada)
  estado.textContent = e.conectada
    ? 'Conectada con Orbe.'
    : e.emparejada
      ? 'Emparejada. Esperando a Orbe (ábrelo; se conecta solo en menos de un minuto).'
      : 'Sin emparejar. Pide un código en Orbe y escríbelo aquí.'
  $('emparejar').hidden = !!e.emparejada
  $('olvidar').hidden = !e.emparejada
}

$('emparejar').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  $('error').textContent = ''
  const r = await pedir({ tipo: 'emparejar', codigo: $('codigo').value.trim() })
  if (!r.ok) $('error').textContent = r.error || 'No se pudo emparejar.'
  $('codigo').value = ''
  await pintar()
})

$('olvidar').addEventListener('click', async () => {
  await pedir({ tipo: 'olvidar' })
  await pintar()
})

void pintar()
setInterval(() => void pintar(), 2000)
