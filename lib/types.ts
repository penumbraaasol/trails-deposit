export interface PortfolioAttributes {
  total: { positions: number };
  changes?: { absolute_1d?: number; percent_1d?: number };
  positions_distribution_by_chain?: Record<string, number>;
}

export interface PositionAttributes {
  name: string;
  quantity: { float: number };
  value: number | null;
  price: number | null;
  changes?: { absolute_1d?: number; percent_1d?: number };
  position_type: string | null;
  fungible_info: {
    name: string;
    symbol: string;
    flags?: { verified?: boolean };
  };
  flags?: { displayable?: boolean };
}

export interface PositionItem {
  attributes: PositionAttributes;
  relationships: {
    chain: { data: { id: string } };
    fungible: { data: { id: string } };
  };
}

export interface PnlAttributes {
  total_gain: number;
  realized_gain: number;
  unrealized_gain: number;
  total_fee: number;
  total_invested: number;
  net_invested: number;
  relative_total_gain_percentage?: number;
}

export interface FungiblePnlBreakdown {
  average_buy_price?: number;
  total_gain: number;
  realized_gain: number;
  unrealized_gain: number;
  relative_unrealized_gain_percentage?: number;
  net_invested: number;
}

export interface PnlBreakdownAttributes extends PnlAttributes {
  breakdown?: {
    by_id?: Record<string, FungiblePnlBreakdown>;
  };
}

export interface WalletApiResponse {
  address: string;
  portfolio: { data: { attributes: PortfolioAttributes } };
  positions: { data: PositionItem[] };
  pnl: { data: { attributes: PnlAttributes } };
  pnlByAsset: { data: { attributes: PnlBreakdownAttributes } } | null;
  error?: string;
}

export interface SimplePosition {
  fungibleId: string;
  name: string;
  symbol: string;
  chain: string;
  quantity: number;
  value: number;
  price: number | null;
  unrealizedGain: number | null;
  unrealizedGainPct: number | null;
}

export function toSimplePositions(res: WalletApiResponse): SimplePosition[] {
  const byId = res.pnlByAsset?.data.attributes.breakdown?.by_id ?? {};

  return res.positions.data
    .filter((p) => p.attributes.flags?.displayable !== false)
    // Drop unverified tokens with no value — almost always spam/airdrop-scam
    // tokens rather than anything the wallet actually holds meaningful value in.
    .filter((p) => p.attributes.fungible_info.flags?.verified !== false || (p.attributes.value ?? 0) > 0)
    .map((p) => {
      const fungibleId = p.relationships.fungible.data.id;
      const assetPnl = byId[fungibleId];
      return {
        fungibleId,
        name: p.attributes.fungible_info.name,
        symbol: p.attributes.fungible_info.symbol,
        chain: p.relationships.chain.data.id,
        quantity: p.attributes.quantity.float,
        value: p.attributes.value ?? 0,
        price: p.attributes.price,
        unrealizedGain: assetPnl?.unrealized_gain ?? null,
        unrealizedGainPct: assetPnl?.relative_unrealized_gain_percentage ?? null,
      };
    })
    .sort((a, b) => b.value - a.value);
}
