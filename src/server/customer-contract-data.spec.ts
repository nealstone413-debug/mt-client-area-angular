import {describe, expect, it, vi} from 'vitest';
import {loadContractSource} from './customer-contract-data';

const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
const single = (data: unknown) => new Response(JSON.stringify({success: true, data}));
function mockCrm(options: {foreignRequisite?: boolean; foreignService?: boolean} = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case '/v1/items/1048': return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      case '/v1/deals': return page([{id: 15, contactId: 8229, categoryId: 11, title: 'Тур', ufCrm_1625825804: '42'}]);
      case '/v1/contacts/8229': return single({id: 8229});
      case '/v1/requisite-links/2/15': return single({entityTypeId: 2, entityId: 15, requisiteId: 90});
      case '/v1/requisites/90': return single({id: 90, entityTypeId: 3, entityId: options.foreignRequisite ? 1 : 8229});
      case '/v1/companies/42': return single({id: 42});
      case '/v1/items/157': return page([{id: 6, parentId2: 15, ufCrm27_1676017437: ['15']}]);
      case '/v1/items/137': return page([{id: 7, parentId2: options.foreignService ? 16 : 15}]);
      case '/v1/items/173': return page([{id: 8, companyId: 42}]);
      case '/v1/addresses': return page([]);
      default: throw new Error('Unexpected request');
    }
  });
}

describe('contract CRM source access', () => {
  it('loads only records linked to the customer and booking', async () => {
    const result = await loadContractSource('key', '87', '8229', '15', mockCrm());
    expect(result).toMatchObject({deal: {id: 15}, contact: {id: 8229}, requisite: {id: 90}, company: {id: 42}, tourists: [{id: 6}], services: [{id: 7}], policies: [{id: 8}]});
  });
  it('refuses a booking that does not belong to the customer', async () => {
    const request = mockCrm();
    await expect(loadContractSource('key', '87', '8229', '16', request)).rejects.toThrow('NOT_FOUND');
    expect(request.mock.calls).toHaveLength(2);
  });
  it('refuses records linked to another customer or booking', async () => {
    for (const option of [{foreignRequisite: true}, {foreignService: true}]) {
      await expect(loadContractSource('key', '87', '8229', '15', mockCrm(option))).rejects.toThrow('CRM_OWNERSHIP_MISMATCH');
    }
  });
});
