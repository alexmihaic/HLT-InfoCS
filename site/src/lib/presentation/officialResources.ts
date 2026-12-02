export interface OfficialChannel {
  label: string;
  href: string;
  purpose: string;
  evidence?: string;
}

interface OfficialResource {
  name: string;
  scope: string;
  channels: readonly OfficialChannel[];
}

export const resourceCheckDate = '2026-12-02';
export const provincialDirectory: OfficialChannel = {
  label: 'Directorio de webs y sedes municipales',
  href: 'https://datosabiertos.dipcas.es/explore/assets/presencia-en-internet-de-los-ayuntamientos-de-la-provincia/view/?ct=col&flg=ca-es&vt=chart',
  purpose: 'Localiza la web institucional o sede que figura para tu ayuntamiento.',
};

export const municipalChannels: Readonly<Record<string, readonly OfficialChannel[]>> = {
  '12009': [{
    label: 'Catálogo de trámites de la sede electrónica',
    href: 'https://e-ajuntament.almassora.es/sta/CarpetaPublic/doEvent?APP_CODE=STA&PAGE_CODE=CATALOGO',
    purpose: 'Busca qué trámites ofrece el Ayuntamiento de Almassora.',
    evidence: 'https://e-ajuntament.almassora.es/sta/CarpetaPublic/Public?APP_CODE=STA&PAGE_CODE=PTS_HOME',
  }],
  '12027': [{
    label: 'Sede electrónica',
    href: 'https://benicarlo.sedipualba.es/',
    purpose: 'Accede al catálogo de trámites del Ayuntamiento de Benicarló.',
    evidence: 'https://www.benicarlo.org/main/pmain-disclaimer.php',
  }],
  '12040': [{
    label: 'Portal de transparencia',
    href: 'https://transparencia.castello.es/es/',
    purpose: 'Consulta información municipal sobre presupuestos, contratos y subvenciones.',
  }, {
    label: 'Canales de atención ciudadana',
    href: 'https://www.castello.es/es/canales-de-comunicacion-ciudadana',
    purpose: 'Consulta los canales de información y contacto que publica el Ayuntamiento.',
  }],
};

export const officialResources: readonly OfficialResource[] = [
  {
    name: 'Diputación de Castellón',
    scope: 'Provincial',
    channels: [provincialDirectory, {
      label: 'Registro General',
      href: 'https://www.dipcas.es/es/registro-general.html',
      purpose: 'Consulta las oficinas de asistencia y sus canales de cita.',
    }, {
      label: 'Portal de transparencia',
      href: 'https://transparencia.dipcas.es/es/',
      purpose: 'Consulta la información que publica la Diputación sobre su actividad.',
    }],
  }, {
    name: 'Generalitat Valenciana',
    scope: 'Autonómico',
    channels: [{
      label: 'Buscador oficial de trámites',
      href: 'https://sede.gva.es/es/cercador-tramits',
      purpose: 'Busca procedimientos, documentación y canales de atención de la Generalitat.',
    }],
  }, {
    name: 'Agencia Estatal Boletín Oficial del Estado',
    scope: 'Estatal',
    channels: [{
      label: 'Boletín Oficial del Estado',
      href: 'https://www.boe.es/',
      purpose: 'Consulta el diario oficial o busca el texto de una publicación.',
    }],
  }, {
    name: 'Intervención General de la Administración del Estado',
    scope: 'Estatal',
    channels: [{
      label: 'Portal público de Subvenciones y Ayudas Públicas',
      href: 'https://www.infosubvenciones.es/bdnstrans/GE/es/inicio',
      purpose: 'Busca convocatorias publicadas en BDNS y consulta sus documentos oficiales.',
      evidence: 'https://www.infosubvenciones.es/bdnstrans/faqs',
    }],
  },
];
