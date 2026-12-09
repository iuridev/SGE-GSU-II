// O pacote do SGE (src/webparts/sge/app/sge-sharepoint.js) já vem pronto do
// Vite, em UMD. O webpack do SPFx não deve reanalisá-lo: ele contém trechos
// que só rodam no Node (fallbacks do TensorFlow etc.) e quebraria o build.
function ehPacoteSGE(caminho) {
  return caminho.replace(/\\/g, '/').endsWith('/webparts/sge/app/sge-sharepoint.js');
}

module.exports = function (config) {
  config.module = config.module || {};
  const atual = config.module.noParse;
  config.module.noParse = atual ? [].concat(atual, ehPacoteSGE) : ehPacoteSGE;
  return config;
};
