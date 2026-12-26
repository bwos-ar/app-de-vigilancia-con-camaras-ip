// Temporizador en un Worker: el navegador no lo frena cuando la pestaña queda de fondo.
let reloj = null;
onmessage = (e) => {
  clearInterval(reloj);
  if (e.data > 0) reloj = setInterval(() => postMessage(0), e.data);
};
