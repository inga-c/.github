'use strict';

const { contexto, inicio, tentar } = require('./limpeza');

tentar('início', () => inicio(contexto()));
