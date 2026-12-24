'use strict';

const { contexto, fim, tentar } = require('./limpeza');

tentar('fim', () => fim(contexto()));
