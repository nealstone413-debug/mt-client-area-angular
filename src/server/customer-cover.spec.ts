import {describe, expect, it, vi} from 'vitest';
import {CustomerCoverService} from './customer-cover';
import sharp from 'sharp';

const image = await sharp({create:{width:10,height:10,channels:3,background:'#225555'}}).webp().toBuffer();
const page = (data: unknown[]) => new Response(JSON.stringify({success:true,data,meta:{hasMore:false}}));
function fixture(options: {existing?: boolean; otherContact?: boolean; addedDuringGeneration?: boolean; people?: boolean; hotel?: string} = {}) {
  let saved = !!options.existing; let generationCalls = 0; let uploads = 0; let afterGeneration = false;
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/items/1048') return page([{id:87,contactId:8229,contactIds:[8229]}]);
    if (u.pathname === '/v1/deals') {
      if (!u.searchParams.get('filter[id]')) return page([{id:15,title:'Tour',contactId:options.otherContact ? 999 : 8229,categoryId:11}]);
      const isSaved = saved || options.addedDuringGeneration && afterGeneration;
      return page([{id:15,contactId:8229,categoryId:11,ufCrm_1625731524:'2027-01-01',ufCrm_1797002107491:isSaved?{id:99,url:'https://private.invalid'}:null}]);
    }
    if (u.pathname === '/v1/items/137') return page([{id:6,parentId2:15,ufCrm29_1654423422178:options.hotel ?? 'Rixos Marina Abu Dhabi'}]);
    if (u.pathname === '/v1/images/generations') { generationCalls++; afterGeneration = true; return new Response(JSON.stringify({data:[{b64_json:image.toString('base64')}]})); }
    if (u.pathname === '/v1/chat/completions') return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({people_present:!!options.people})}}]}));
    if (u.pathname === '/v1/deals/15/files/ufCrm_1797002107491' && init?.method === 'POST') { uploads++; saved = true; return new Response(JSON.stringify({success:true,data:{outcome:'applied',fileId:99}})); }
    if (u.pathname === '/v1/deals/15/files/ufCrm_1797002107491/99/download') return new Response(image);
    throw Error('Unexpected request '+u.pathname);
  });
  return {request, stats: () => ({generationCalls,uploads})};
}

describe('booking cover', () => {
  it('serves an existing owned cover without generating or disclosing its CRM URL', async () => {
    const f=fixture({existing:true}); const cover=await new CustomerCoverService(f.request).getCover('key','87','8229','15');
    expect(cover?.bytes.equals(image)).toBe(true); expect(cover?.type).toBe('image/webp'); expect(f.stats()).toEqual({generationCalls:0,uploads:0});
  });
  it('rejects another customer before starting generation', async () => {
    const f=fixture({otherContact:true}); await expect(new CustomerCoverService(f.request).getCover('key','87','8229','15')).rejects.toThrow();
    expect(f.stats()).toEqual({generationCalls:0,uploads:0});
  });
  it('deduplicates concurrent generation and writes one cover', async () => {
    const f=fixture(); const service=new CustomerCoverService(f.request);
    const [a,b]=await Promise.all([service.getCover('key','87','8229','15'),service.getCover('key','87','8229','15')]);
    expect(a?.bytes.equals(image)).toBe(true); expect(b?.bytes.equals(image)).toBe(true); expect(f.stats()).toEqual({generationCalls:1,uploads:1});
    const call=f.request.mock.calls.find(([input])=>String(input).endsWith('/v1/images/generations'));
    const body=JSON.parse(String(call?.[1]?.body)); expect(body.model).toBe('bitrix/bitrixgpt-5.6-image'); expect(body.prompt).toContain('Rixos Marina Abu Dhabi');
    expect(body.prompt).not.toContain('Иван'); expect(body.prompt).not.toContain('15'); expect(body.output_format).toBe('webp');
  });
  it('uses a cover added by a manager while generation was in progress', async () => {
    const f=fixture({addedDuringGeneration:true}); const cover=await new CustomerCoverService(f.request).getCover('key','87','8229','15');
    expect(cover?.bytes.equals(image)).toBe(true); expect(f.stats()).toEqual({generationCalls:1,uploads:0});
  });
  it('generates a cover for a vessel whose name includes a colon', async () => {
    const f = fixture({hotel: 'Теплоход: Николай Чернышевский'});
    await new CustomerCoverService(f.request).getCover('key','87','8229','15');
    expect(f.stats()).toEqual({generationCalls:1,uploads:1});
  });
  it('does not save generated images when the review detects people', async () => {
    const f = fixture({people: true});
    await expect(new CustomerCoverService(f.request).getCover('key','87','8229','15')).rejects.toThrow('IMAGE_REVIEW_REJECTED');
    expect(f.stats().uploads).toBe(0);
  });
});
