import { randomBytes, createHash } from 'crypto';
import { DOMParser } from '@xmldom/xmldom';
import {
  COMMODITIES,
  HS_HEADING,
  NET_WEIGHT_TOLERANCE_PERCENT,
} from '~~/shared/utils/constants.js';
import { removeHoles } from '~~/shared/utils/remove-holes.js';
import { repairGeometry, roundGeometry } from '~~/shared/utils/repair-geometry.js';

/** @typedef {'AVAILABLE' | 'SUBMITTED' | 'REJECTED' | 'WITHDRAWN' | 'ARCHIVED' | 'SUSPENDED' | 'UPDATED' | 'GROUPED' | 'OBSOLETE' | 'CANCELLED' | 'UNKNOWN'} TracesStatus */

/** @typedef {{id: string, name: string, address: import('~~/shared/utils/utils.js').PostalAddress, identifierType: import('~/utils/utils').IdentifierType, identifierValue: string}} User */

/**
 * @typedef {Object} StatementInfo
 * @property {string} sdId
 * @property {string} [internalReferenceNumber] Hash of the submitting user's login id, see getInternalReferenceHash()
 * @property {string} [referenceNumber]
 * @property {string} [verificationNumber]
 * @property {TracesStatus} status
 * @property {string} date
 * @property {number} [version] Incremented by TRACES with every update
 * @property {Array<PlainCommodityDataWithKey>} [commodities]
 * @property {boolean} [geolocationVisible] Whether the geolocations may be viewed by those who know the reference and verification numbers
 * @property {string} [commoditiesSummary] Short summary of commodities (for display in list)
 */

/**
 * @typedef {Object} StatementPayload
 * @property {Array<PlainCommodityDataWithKey>} commodities
 * @property {boolean} geolocationVisible
 */

/** @typedef {StatementInfo & StatementPayload} StatementData */

/**
 * @typedef {Object} CommodityData
 * @property {import('~/composables/useStatement').Quantity|import('vue').Ref<import('~/composables/useStatement').Quantity>} quantity
 * @property {import('geojson').FeatureCollection<import('geojson').Geometry | null>|import('vue').Ref<import('geojson').FeatureCollection<import('geojson').Geometry | null>>} geojson
 * @property {import('~/composables/useStatement').Address|import('vue').Ref<import('~/composables/useStatement').Address>} [address] Override for the producer postal address; defaults to the user's address.
 * @property {boolean|import('vue').Ref<boolean>} [geolocation] Whether the drawn geolocation ("Geolokalisation") is submitted as the producer location instead of the postal address ("Postanschrift").
 */

/**
 * @typedef {{key: import('~~/shared/utils/constants.js').Commodity} & CommodityData} CommodityDataWithKey
 */

/**
 * Commodity data without refs, as sent to and returned by the API.
 * @typedef {Object} PlainCommodityData
 * @property {import('~/composables/useStatement').Quantity} quantity
 * @property {import('geojson').FeatureCollection<import('geojson').Geometry | null>} geojson
 * @property {import('~/composables/useStatement').Address} [address] Override for the producer postal address; defaults to the user's address.
 * @property {boolean} [geolocation] Whether the drawn geolocation ("Geolokalisation") is submitted as the producer location instead of the postal address ("Postanschrift").
 */

/**
 * @typedef {{key: import('~~/shared/utils/constants.js').Commodity} & PlainCommodityData} PlainCommodityDataWithKey
 */

// TRACES API Specification and documentation:
// https://circabc.europa.eu/ui/group/34861680-e799-4d7c-bbad-da83c45da458/library/3819b9e2-b889-4714-9bb3-b4dde1ebe649

const errorNS = 'http://ec.europa.eu/sanco/tracesnt/error/v01';
// All operations (including getSd*) use SOAPActions in the simplified-declaration namespace;
// the V3 quirk of getSd* using the due-diligence-statement namespace is gone in V4.
const sdNS = 'http://ec.europa.eu/tracesnt/certificate/eudr/simplified-declaration/v4';
const commonNS = 'http://ec.europa.eu/tracesnt/certificate/eudr/common/v4';
// The base header namespace (WS-Security, WebServiceClientId) stays at v4 for all service versions.
const baseNS = 'http://ec.europa.eu/sanco/tracesnt/base/v4';
// WSDL (drop "acceptance." for production):
// https://acceptance.eudr.webcloud.ec.europa.eu/tracesnt/ws/EUDRSimplifiedDeclarationServiceV4?wsdl
// Migration guide:
// https://eudr.webcloud.ec.europa.eu/tracesnt/help/eudr-documentation/operator/migration/sd-v3-to-v4-migration.html
// In the schema, `referenceNumber` is the "declaration identifier" (Identifikationsnummer) of a
// simplified declaration; `uuid`/`sdIdentifier` is the technical TRACES id.
const tracesEndpoint = `${process.env.TRACES_WS_URL}EUDRSimplifiedDeclarationServiceV4`;
const soapEnvNS = 'http://schemas.xmlsoap.org/soap/envelope/';

// TRACES limits: 5 calls/s per IP, 10,000 calls/min globally (Operator API Reference v1.2, §2.3).
// Experiments showed bursts beyond that being slowed down rather than rejected, and the spec
// does not document a throttled response, so anything that looks like an overloaded or
// unreachable service is treated as "busy".
const READ_TIMEOUT = 10000;
const SUBMIT_TIMEOUT = 30000;
const READ_ATTEMPTS = 3;
const MAX_RETRY_DELAY = 5000;
// Messages returned as `error` or thrown by this module are complete sentences shown to the user
// as they are, including advice on what to do next. They name "das EU-Informationssystem TRACES"
// so users can tell that the problem is on the EU side.
const BUSY_MESSAGE =
  'Das EU-Informationssystem TRACES ist derzeit überlastet oder nicht erreichbar. Bitte versuchen Sie es in ein paar Minuten erneut.';
const SUBMIT_UNCERTAIN_MESSAGE =
  'Das EU-Informationssystem TRACES hat nicht rechtzeitig geantwortet. Möglicherweise wurde die Erklärung trotzdem erstellt. Bitte prüfen Sie unter "Mein Konto" — "Meine Identifikationsnummern", ob sie dort aufscheint, bevor Sie es erneut versuchen.';
const UPDATE_UNCERTAIN_MESSAGE =
  'Das EU-Informationssystem TRACES hat nicht rechtzeitig geantwortet. Möglicherweise wurden die Änderungen trotzdem übernommen. Bitte prüfen Sie unter "Mein Konto" — "Meine Identifikationsnummern" die Version der Erklärung, bevor Sie es erneut versuchen.';
const WITHDRAW_UNCERTAIN_MESSAGE =
  'Das EU-Informationssystem TRACES hat nicht rechtzeitig geantwortet. Möglicherweise wurde die Erklärung trotzdem zurückgezogen. Bitte prüfen Sie unter "Mein Konto" — "Meine Identifikationsnummern", ob sie dort noch aufscheint, bevor Sie es erneut versuchen.';
const SUBMIT_UNEXPECTED_MESSAGE =
  'Das EU-Informationssystem TRACES hat eine unerwartete Antwort geliefert. Möglicherweise wurde die Erklärung trotzdem erstellt. Bitte prüfen Sie unter "Mein Konto" — "Meine Identifikationsnummern", ob sie dort aufscheint, bevor Sie es erneut versuchen.';
const BLOCKED_MESSAGE =
  'Aufgrund eines technischen Fehlers im EU-Informationssystem TRACES konnte Ihre Erklärung nicht übermittelt werden. Der Fehler liegt nicht an Ihren Angaben. Bitte versuchen Sie es noch einmal. Wenn der Fehler weiterhin auftritt, wenden Sie sich an service.entwaldung@bmluk.gv.at.';
export const UNEXPECTED_MESSAGE =
  'Das EU-Informationssystem TRACES hat eine unerwartete Antwort geliefert. Bitte versuchen Sie es später erneut.';

/**
 * @param {string} text
 * @returns {import('@xmldom/xmldom').Document | null} null if the text is not XML
 */
function parseXml(text) {
  try {
    return new DOMParser({ onError: () => {} }).parseFromString(text, 'text/xml');
  } catch {
    return null;
  }
}

/**
 * Error message from a SOAP fault, or an empty string if there is none.
 * @param {import('@xmldom/xmldom').Document} xml
 * @returns {string}
 */
function getFaultMessage(xml) {
  const faultString = xml.getElementsByTagName('faultstring').item(0)?.textContent?.trim();
  const messageElements = xml.getElementsByTagNameNS(errorNS, 'Message');
  const messages = [];
  for (let i = 0; i < messageElements.length; ++i) {
    const message = messageElements.item(i)?.textContent?.trim();
    if (message) {
      messages.push(message);
    }
  }
  const detail = [faultString, messages.join(' ')].filter(Boolean).join(': ');
  if (!detail) {
    return '';
  }
  const errors = messages.length > 1 ? 'Fehler' : 'einen Fehler';
  const end = /[.!?]$/.test(detail) ? '' : '.';
  return `Das EU-Informationssystem TRACES meldet ${errors}: „${detail}“${end}`;
}

/**
 * @param {number} attempt 1-based attempt that just failed
 * @param {string | null} [retryAfter] Retry-After header value
 * @returns {number} ms
 */
function getRetryDelay(attempt, retryAfter) {
  const seconds = Number(retryAfter);
  if (retryAfter && Number.isFinite(seconds)) {
    return Math.min(seconds * 1000, MAX_RETRY_DELAY);
  }
  return Math.min(1000 * 2 ** (attempt - 1) + Math.random() * 500, MAX_RETRY_DELAY);
}

/**
 * @typedef {Object} TracesResponse
 * @property {number} status
 * @property {Headers} headers
 * @property {string} text
 * @property {import('@xmldom/xmldom').Document | null} xml
 * @property {boolean} isSoap
 */

/**
 * Send a SOAP request to TRACES.
 *
 * Throws a 500 error with a user-facing message when TRACES is busy or unreachable: HTTP 429/502/503/504, a 5xx response
 * without a SOAP envelope (e.g. from a proxy), a network error or a timeout. SOAP faults are
 * not errors here - TRACES sends every fault with HTTP 500, and callers inspect them.
 *
 * Reads are retried with backoff, except after a timeout, because retrying would only add
 * load to an already slow service. Submits are never retried, because a request that timed
 * out may still have been processed.
 * @param {string} soapAction
 * @param {() => string} getBody Called per attempt, so every attempt gets a fresh nonce and timestamp
 * @param {{ submit?: boolean, uncertainMessage?: string }} [options]
 * @returns {Promise<TracesResponse>}
 */
async function tracesRequest(
  soapAction,
  getBody,
  { submit = false, uncertainMessage = SUBMIT_UNCERTAIN_MESSAGE } = {},
) {
  const attempts = submit ? 1 : READ_ATTEMPTS;
  const action = soapAction.split('/').pop();
  for (let attempt = 1; ; attempt++) {
    /** @type {string} */
    let reason;
    /** @type {string | null} */
    let retryAfter = null;
    let timedOut = false;
    // Only a timeout (ours or a gateway's 504) means TRACES may have processed the request without
    // us getting the answer. Other failures happen before TRACES accepts the request.
    /** @type {boolean} */
    let maybeProcessed;
    try {
      const response = await fetch(tracesEndpoint, {
        method: 'POST',
        body: getBody(),
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          'SOAPAction': soapAction,
        },
        signal: AbortSignal.timeout(submit ? SUBMIT_TIMEOUT : READ_TIMEOUT),
      });
      const text = await response.text();
      const xml = parseXml(text);
      const isSoap = !!xml?.getElementsByTagNameNS(soapEnvNS, 'Envelope').length;
      const busy =
        [429, 502, 503, 504].includes(response.status) || (response.status >= 500 && !isSoap);
      if (!busy) {
        return { status: response.status, headers: response.headers, text, xml, isSoap };
      }
      reason = `HTTP ${response.status}`;
      retryAfter = response.headers.get('retry-after');
      maybeProcessed = response.status === 504;
    } catch (error) {
      timedOut = error instanceof Error && error.name === 'TimeoutError';
      maybeProcessed = timedOut;
      reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }

    console.error(`TRACES ${action} unavailable (attempt ${attempt}/${attempts}): ${reason}`);
    if (attempt >= attempts || timedOut) {
      // Not 503: DigitalOcean App Platform replaces an app's 503 response with its own error page
      // (and status 504), so the message would never reach the user.
      throw createError({
        status: 500,
        statusMessage: 'TRACES Unavailable',
        message: submit && maybeProcessed ? uncertainMessage : BUSY_MESSAGE,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, getRetryDelay(attempt, retryAfter)));
  }
}

/**
 * Escape a value for use as XML text content.
 * @param {string|number} value
 * @returns {string}
 */
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Generate Nonce
 * @returns {string}
 */
function generateNonce() {
  return randomBytes(16).toString('base64');
}

/**
 * Get a hash representing the unique login id, because TRACES' internal reference numbers
 * are limited to 14 characters.
 * @param {string} id
 * @returns {string}
 */
export function getInternalReferenceHash(id) {
  const hash = createHash('sha256').update(String(id)).digest('hex');
  return BigInt(`0x${hash}`).toString(36).slice(0, 14);
}

/**
 * Get current timestamp in UTC format
 * @returns {string}
 */
function getCreated() {
  return new Date().toISOString();
}

/**
 * Generate Expires timestamp (20 seconds after Created)
 * @param {string} created
 * @returns {string}
 */
function getExpires(created) {
  const createdDate = new Date(created);
  createdDate.setSeconds(createdDate.getSeconds() + 20); // Set expiration to 20 seconds later
  return createdDate.toISOString();
}

/**
 * Generate Password Digest
 * @param {string} nonce
 * @param {string} created
 * @param {string} [password]
 * @returns {string}
 */
function generatePasswordDigest(nonce, created, password = '') {
  let pd = Int8Array.from([
    ...Int8Array.from(Buffer.from(nonce, 'base64')),
    ...Int8Array.from(Buffer.from(created)),
    ...Int8Array.from(Buffer.from(password)),
  ]);
  return createHash('sha1').update(pd).digest('base64');
}

function getHeader() {
  const username = process.env.TRACES_USERNAME;
  const password = process.env.TRACES_AUTHKEY;
  const nonce = generateNonce();
  const created = getCreated();
  const expires = getExpires(created);
  const passwordDigest = generatePasswordDigest(nonce, created, password);
  return `
    <soapenv:Header>
      <wsse:Security xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"
        xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" soapenv:mustUnderstand="1">
        <wsu:Timestamp wsu:Id="TS">
          <wsu:Created>${created}</wsu:Created>
          <wsu:Expires>${expires}</wsu:Expires>
        </wsu:Timestamp>
        <wsse:UsernameToken wsu:Id="UsernameToken">
          <wsse:Username>${username}</wsse:Username>
          <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${passwordDigest}</wsse:Password>
          <wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce}</wsse:Nonce>
          <wsu:Created>${created}</wsu:Created>
        </wsse:UsernameToken>
      </wsse:Security>
      <v4:WebServiceClientId>${process.env.TRACES_WS_CLIENT_ID}</v4:WebServiceClientId>
    </soapenv:Header>`;
}

/**
 * @param {import('geojson').FeatureCollection<import('geojson').Geometry | null>} geojson
 * @returns {import('geojson').FeatureCollection<import('geojson').Geometry | null>}
 */
function getTracesGeojson(geojson) {
  const withoutHoles = removeHoles(geojson);
  return {
    ...withoutHoles,
    features: withoutHoles.features.flatMap((feature) => {
      const rounded = roundGeometry(feature.geometry);
      const { geometry, changed } = repairGeometry(rounded, { allowHoles: false });
      if (!changed) {
        return [{ ...feature, geometry: rounded }];
      }
      return geometry ? [{ ...feature, geometry }] : [];
    }),
  };
}

/**
 * @param {Array<PlainCommodityDataWithKey>} commodities
 */
function getCommoditiesXML(commodities) {
  const commodityXMLs = [];
  for (const commodity of commodities) {
    const geojson = commodity.geojson;
    const key = commodity.key;
    const producerAddress = commodity.address;
    const hsCodes = /** @type {Array<import('~~/shared/utils/constants').HSCode>} */ (
      Object.keys(commodity.quantity)
    );
    for (const hsCode of hsCodes) {
      const quantity = /** @type {number} */ (commodity.quantity[hsCode]);
      if (!quantity) {
        continue;
      }

      const quantityUnits =
        COMMODITIES[/** @type {import('~~/shared/utils/constants.js').Commodity} */ (key)].units;

      /** @type {string} */
      let quantityInfo;
      // netWeight is only mandatory for IMPORT/EXPORT; for DOMESTIC a supplementary
      // unit alone is a valid quantity.
      switch (quantityUnits) {
        case 'm³':
          quantityInfo = `
          <eudrCommon:supplementaryUnit>${quantity}</eudrCommon:supplementaryUnit>
          <eudrCommon:supplementaryUnitQualifier>MTQ</eudrCommon:supplementaryUnitQualifier>
        `;
          break;
        case 't':
          // For DOMESTIC, netWeight requires a percentage estimate or deviation (0-25).
          // Quantities are often yield-based estimates, so the maximum is used.
          // netWeight is in kg, converted from t.
          quantityInfo = `
          <eudrCommon:percentageEstimationOrDeviation>${NET_WEIGHT_TOLERANCE_PERCENT}</eudrCommon:percentageEstimationOrDeviation>
          <eudrCommon:netWeight>${quantity * 1000}</eudrCommon:netWeight>
        `;
          break;
        case 'Stk.': // NAR - number of articles
          quantityInfo = `
          <eudrCommon:supplementaryUnit>${quantity}</eudrCommon:supplementaryUnit>
          <eudrCommon:supplementaryUnitQualifier>NAR</eudrCommon:supplementaryUnitQualifier>
        `;
          break;
        default:
          throw new Error('Invalid quantity units');
      }

      const descriptor = `
        <sd:descriptors>
          <eudrCommon:descriptionOfGoods>${HS_HEADING[hsCode]}</eudrCommon:descriptionOfGoods>
          <eudrCommon:goodsMeasure>
            ${quantityInfo}
          </eudrCommon:goodsMeasure>
        </sd:descriptors>`;
      const hsHeading = `<sd:hsHeading>${hsCode}</sd:hsHeading>`;

      const tracesGeojson = commodity.geolocation && geojson ? getTracesGeojson(geojson) : null;
      const hasGeometry = tracesGeojson?.features.some((f) => f.geometry);
      const producerLocation = hasGeometry
        ? `<sd:producerLocation>
              <sd:geometryGeojson>${btoa(JSON.stringify(tracesGeojson))}</sd:geometryGeojson>
            </sd:producerLocation>`
        : producerAddress
          ? `<sd:producerLocation>
              <sd:postalAddress>
                <sd:producerStreet>${escapeXml(producerAddress.street)}</sd:producerStreet>
                <sd:producerPostalCode>${escapeXml(producerAddress.postalCode)}</sd:producerPostalCode>
                <sd:producerCity>${escapeXml(producerAddress.city)}</sd:producerCity>
              </sd:postalAddress>
            </sd:producerLocation>`
          : '';

      commodityXMLs.push(`
        <sd:commodities>
          ${descriptor}
          ${hsHeading}
          <sd:producers>
            <sd:producerCountry>AT</sd:producerCountry>
            ${producerLocation}
          </sd:producers>
        </sd:commodities>`);
    }
  }
  return commodityXMLs.join('\n');
}

/**
 * @param {Array<PlainCommodityDataWithKey>} commodities
 * @param {boolean} geolocationVisible
 * @param {User} user
 * @returns {string}
 */
function getStatementXML(commodities, geolocationVisible, user) {
  const commoditiesXML = getCommoditiesXML(commodities);
  const operatorAddress = `<eudrCommon:operatorAddress>
                <eudrCommon:country>AT</eudrCommon:country>
                <eudrCommon:street>${escapeXml(user.address.street)}</eudrCommon:street>
                <eudrCommon:postalCode>${escapeXml(user.address.postalCode)}</eudrCommon:postalCode>
                <eudrCommon:city>${escapeXml(user.address.city)}</eudrCommon:city>
              </eudrCommon:operatorAddress>`;
  // TIN may have been entered with blanks or slashes (e.g. "12 345/6789"), TRACES wants digits only
  const identifierValue =
    user.identifierType === 'TIN' ? user.identifierValue?.replace(/\D/g, '') : user.identifierValue;
  const representedOperatorXML = `<sd:representedOperator>
              <eudrCommon:operatorReferenceNumber>
                <eudrCommon:identifierType>${escapeXml(user.identifierType?.toLowerCase())}</eudrCommon:identifierType>
                <eudrCommon:identifierValue>${escapeXml(identifierValue)}</eudrCommon:identifierValue>
              </eudrCommon:operatorReferenceNumber>
              ${operatorAddress}
              <eudrCommon:operatorName>${escapeXml(user.name)}</eudrCommon:operatorName>
            </sd:representedOperator>`;

  return `<sd:statement>
            <sd:internalReferenceNumber>${getInternalReferenceHash(user.id)}</sd:internalReferenceNumber>
            <sd:activityType>DOMESTIC</sd:activityType>
            ${representedOperatorXML}
            <sd:countryOfActivity>AT</sd:countryOfActivity>
            ${commoditiesXML}
            <sd:geoLocationConfidential>${!geolocationVisible}</sd:geoLocationConfidential>
          </sd:statement>`;
}

/**
 * @param {string} requestXML
 * @returns {string}
 */
function getEnvelope(requestXML) {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <soapenv:Envelope xmlns:soapenv="${soapEnvNS}"
      xmlns:sd="${sdNS}"
      xmlns:eudrCommon="${commonNS}"
      xmlns:v4="${baseNS}">
      ${getHeader()}
      <soapenv:Body>
        ${requestXML}
      </soapenv:Body>
    </soapenv:Envelope>`;
}

/**
 * @param {Array<string>} sdIds TRACES UUIDs
 * @returns {string}
 */
function getRetrieveSdXML(sdIds) {
  const uuidListXML = sdIds
    .map(
      (id) =>
        `<sd:uuidAndVersionNumberList><eudrCommon:uuid>${escapeXml(id)}</eudrCommon:uuid></sd:uuidAndVersionNumberList>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
    <soapenv:Envelope xmlns:soapenv="${soapEnvNS}"
      xmlns:sd="${sdNS}"
      xmlns:eudrCommon="${commonNS}"
      xmlns:v4="${baseNS}">
      ${getHeader()}
      <soapenv:Body>
        <sd:GetSdRequest>
          ${uuidListXML}
        </sd:GetSdRequest>
      </soapenv:Body>
    </soapenv:Envelope>`;
}

/**
 * SOAP responses in full, others (e.g. the error page of a proxy) as a single line.
 * @param {TracesResponse} response
 * @returns {string}
 */
function describeErrorResponse({ status, headers, text, isSoap }) {
  if (isSoap) {
    return `HTTP ${status} ${text}`;
  }
  const title = text.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
  const content = title ? `title: ${title}` : `body: ${text.slice(0, 200)}`;
  const headerEntries = [...headers].filter(([name]) => name !== 'set-cookie');
  return `HTTP ${status}, no SOAP response, ${content.replace(/\s+/g, ' ')}, headers: ${JSON.stringify(Object.fromEntries(headerEntries))}`;
}

/**
 * @param {TracesResponse} response
 * @returns {string}
 */
function getSubmitErrorMessage({ status, xml, isSoap }) {
  // The firewall in front of TRACES rejects some values, e.g. names ending in "lock"
  if (status === 403 && !isSoap) {
    return BLOCKED_MESSAGE;
  }
  return (xml && getFaultMessage(xml)) || UNEXPECTED_MESSAGE;
}

/**
 * @param {string} operation
 * @param {TracesResponse} response
 * @param {Array<PlainCommodityDataWithKey>} commodities
 * @param {boolean} geolocationVisible
 * @param {User} user
 */
function logSubmitError(operation, response, commodities, geolocationVisible, user) {
  console.error(`TRACES ${operation} error:`, describeErrorResponse(response));
  // The submitted data, to find out which values TRACES rejects. Not the XML body, which carries
  // the credentials in its header; geometries are summarized, they can be large.
  console.error(
    `TRACES ${operation} error data:`,
    JSON.stringify({
      internalReferenceNumber: getInternalReferenceHash(user.id),
      operatorName: user.name,
      identifierType: user.identifierType,
      identifierValue: user.identifierValue,
      operatorAddress: user.address,
      commodities: commodities.map(({ geojson, ...commodity }) => ({
        ...commodity,
        geojson: geojson ? `${geojson.features?.length ?? 0} feature(s)` : geojson,
      })),
      geolocationVisible,
    }),
  );
}

/**
 * @param {Array<PlainCommodityDataWithKey>} commodities
 * @param {boolean} geolocationVisible
 * @param {User} user
 * @returns {Promise<{ sdId: string | undefined, error: string | undefined }>}
 */
export async function submitSD(commodities, geolocationVisible, user) {
  if (!user) {
    throw new Error('User is required for SD submission');
  }
  const statementXML = getStatementXML(commodities, geolocationVisible, user);
  const response = await tracesRequest(
    `${sdNS}/submitSd`,
    () =>
      getEnvelope(`<sd:SubmitSdRequest>
          <sd:operatorRole>REPRESENTATIVE_MSPO</sd:operatorRole>
          ${statementXML}
        </sd:SubmitSdRequest>`),
    { submit: true },
  );
  const { status, xml } = response;
  if (status >= 400 || !xml) {
    logSubmitError('submit', response, commodities, geolocationVisible, user);
    return {
      sdId: undefined,
      error: getSubmitErrorMessage(response),
    };
  }

  const sdId = xml.getElementsByTagNameNS(sdNS, 'sdIdentifier').item(0)?.textContent || undefined;
  if (!sdId) {
    console.error('TRACES submit response without sdIdentifier:', response.text);
    return { sdId: undefined, error: SUBMIT_UNEXPECTED_MESSAGE };
  }
  return { sdId, error: undefined };
}

/**
 * @param {import('@xmldom/xmldom').Document} xml
 * @returns {{ version: number | undefined, status: TracesStatus | undefined }}
 */
function getModificationResult(xml) {
  const version = Number(xml.getElementsByTagNameNS(sdNS, 'version').item(0)?.textContent);
  const status = xml.getElementsByTagNameNS(sdNS, 'status').item(0)?.textContent;
  return {
    version: Number.isInteger(version) ? version : undefined,
    status: /** @type {TracesStatus | undefined} */ (status || undefined),
  };
}

/**
 * Only possible while the statement is AVAILABLE. TRACES keeps the sdId and assigns a new version.
 * @param {string} sdId
 * @param {Array<PlainCommodityDataWithKey>} commodities
 * @param {boolean} geolocationVisible
 * @param {User} user
 * @returns {Promise<{ version?: number, status?: TracesStatus, error?: string }>}
 */
export async function updateSD(sdId, commodities, geolocationVisible, user) {
  const statementXML = getStatementXML(commodities, geolocationVisible, user);
  const response = await tracesRequest(
    `${sdNS}/updateSd`,
    () =>
      getEnvelope(`<sd:UpdateSdRequest>
          <sd:sdIdentifier>${escapeXml(sdId)}</sd:sdIdentifier>
          ${statementXML}
        </sd:UpdateSdRequest>`),
    { submit: true, uncertainMessage: UPDATE_UNCERTAIN_MESSAGE },
  );
  const { status, xml } = response;
  if (status >= 400 || !xml) {
    logSubmitError('update', response, commodities, geolocationVisible, user);
    return { error: getSubmitErrorMessage(response) };
  }
  return getModificationResult(xml);
}

/**
 * Only possible while the statement is AVAILABLE.
 * @param {string} sdId
 * @returns {Promise<{ status?: TracesStatus, error?: string }>}
 */
export async function withdrawSD(sdId) {
  const { status, text, xml } = await tracesRequest(
    `${sdNS}/withdrawSd`,
    () =>
      getEnvelope(`<sd:WithdrawSdRequest>
          <sd:sdIdentifier>${escapeXml(sdId)}</sd:sdIdentifier>
        </sd:WithdrawSdRequest>`),
    { submit: true, uncertainMessage: WITHDRAW_UNCERTAIN_MESSAGE },
  );
  if (status >= 400 || !xml) {
    console.error('TRACES withdraw error:', text);
    return { error: (xml && getFaultMessage(xml)) || UNEXPECTED_MESSAGE };
  }
  return { status: getModificationResult(xml).status };
}

/**
 * @param {import('@xmldom/xmldom').Element} overview
 * @returns {number | undefined}
 */
function getVersion(overview) {
  const version = Number(overview.getElementsByTagNameNS(commonNS, 'version').item(0)?.textContent);
  return Number.isInteger(version) && version > 0 ? version : undefined;
}

/**
 * @param {Array<string>} sdIds TRACES identifiers, at most 100 (TRACES limit per call)
 * @returns {Promise<{statements?: Array<StatementInfo>, error?: string}>}
 */
export async function retrieveSd(sdIds) {
  const { status, text, xml } = await tracesRequest(`${sdNS}/getSd`, () => getRetrieveSdXML(sdIds));
  if (!xml) {
    console.error('TRACES getSd: invalid response:', status, text);
    return { error: UNEXPECTED_MESSAGE };
  }
  if (xml.getElementsByTagNameNS(sdNS, 'NotFoundException').length > 0) {
    return { statements: [] };
  }
  if (status >= 400) {
    console.error('TRACES getSd error:', status, text);
    return { error: getFaultMessage(xml) || UNEXPECTED_MESSAGE };
  }
  const overviewElements = xml.getElementsByTagNameNS(sdNS, 'sdOverviewList');
  const statementInfos = [];
  for (let i = 0, ii = overviewElements.length; i < ii; i++) {
    const overview = overviewElements.item(i);
    const sdId = overview?.getElementsByTagNameNS(commonNS, 'uuid').item(0)?.textContent;
    const date = overview?.getElementsByTagNameNS(commonNS, 'date').item(0)?.textContent;
    const status = overview?.getElementsByTagNameNS(commonNS, 'status').item(0)?.textContent;
    if (!sdId || !date || !status) {
      continue;
    }
    const internalReferenceNumber =
      overview.getElementsByTagNameNS(commonNS, 'internalReferenceNumber').item(0)?.textContent ||
      undefined;
    const referenceNumber =
      overview.getElementsByTagNameNS(commonNS, 'referenceNumber').item(0)?.textContent ||
      undefined;
    const verificationNumber =
      overview.getElementsByTagNameNS(commonNS, 'verificationNumber').item(0)?.textContent ||
      undefined;
    statementInfos.push({
      sdId,
      internalReferenceNumber,
      referenceNumber,
      verificationNumber,
      status: /** @type {TracesStatus} */ (status),
      date,
      version: getVersion(overview),
    });
  }
  return { statements: statementInfos };
}

/**
 * @param {string} internalReference
 * @returns {Promise<{statements?: Array<StatementInfo>, error?: string | undefined}>}
 */
export async function retrieveSdByInternalReference(internalReference) {
  const getBody = () => `<soapenv:Envelope xmlns:soapenv="${soapEnvNS}"
    xmlns:sd="${sdNS}"
    xmlns:v4="${baseNS}">
        ${getHeader()}
        <soapenv:Body>
            <sd:GetSdByInternalReferenceRequest>
                <sd:internalReference>${getInternalReferenceHash(internalReference)}</sd:internalReference>
            </sd:GetSdByInternalReferenceRequest>
        </soapenv:Body>
    </soapenv:Envelope>`;

  const { status, text, xml } = await tracesRequest(`${sdNS}/getSdByInternalReference`, getBody);
  if (!xml) {
    console.error('TRACES getSdByInternalReference: invalid response:', status, text);
    return { error: UNEXPECTED_MESSAGE };
  }
  const error = getFaultMessage(xml);
  // TRACES answers a query without any matching statements with an HTTP 500 SOAP
  // fault ("Declaration not found.") carrying a NotFoundException detail. That is
  // not an error for us - the user simply has no statements yet, so report an
  // empty list instead of a server error.
  if (xml.getElementsByTagNameNS(sdNS, 'NotFoundException').length > 0) {
    return { statements: [] };
  }
  if (status >= 400) {
    console.error('TRACES getSdByInternalReference error:', status, text);
    return {
      error: error || UNEXPECTED_MESSAGE,
    };
  }

  const overviewElements = xml.getElementsByTagNameNS(sdNS, 'sdOverviewList');
  const statements = [];
  for (let i = 0; i < overviewElements.length; i++) {
    const overview = /** @type {import('@xmldom/xmldom').Element} */ (overviewElements.item(i));
    const sdId = overview.getElementsByTagNameNS(commonNS, 'uuid').item(0)?.textContent;
    if (!sdId) {
      console.error('TRACES getSdByInternalReference: no sdId in response:', text);
      return { error: UNEXPECTED_MESSAGE };
    }
    const date = overview.getElementsByTagNameNS(commonNS, 'date').item(0)?.textContent;
    if (!date) {
      console.error('TRACES getSdByInternalReference: no date in response:', text);
      return { error: UNEXPECTED_MESSAGE };
    }
    statements.push({
      sdId,
      referenceNumber:
        overview.getElementsByTagNameNS(commonNS, 'referenceNumber').item(0)?.textContent ||
        undefined,
      verificationNumber:
        overview.getElementsByTagNameNS(commonNS, 'verificationNumber').item(0)?.textContent ||
        undefined,
      status:
        /** @type {TracesStatus} */ (
          overview.getElementsByTagNameNS(commonNS, 'status').item(0)?.textContent
        ) || 'UNKNOWN',
      date,
      version: getVersion(overview),
    });
  }

  return { statements, error };
}
