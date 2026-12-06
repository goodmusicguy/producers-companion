// Weather proxy for the dashboard's Bengaluru location.
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  var lat = Number(req.query.lat || '12.9716');
  var lon = Number(req.query.lon || '77.5946');
  if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return res.status(400).json({ error: 'Invalid coordinates', code: 'INVALID_COORDINATES' });
  }

  var url = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude=' + lat +
    '&longitude=' + lon +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
    '&hourly=apparent_temperature,relative_humidity_2m' +
    '&timezone=Asia%2FKolkata' +
    '&forecast_days=1';

  try {
    var response = await fetch(url);
    if (!response.ok) {
      return res.status(502).json({ error: 'Weather provider request failed', code: 'WEATHER_PROVIDER_ERROR' });
    }
    var data = await response.json();
    if (!data.current || !data.hourly || !data.hourly.time || !data.hourly.apparent_temperature || !data.hourly.relative_humidity_2m) {
      return res.status(502).json({ error: 'Weather provider returned incomplete data', code: 'WEATHER_DATA_INCOMPLETE' });
    }
    res.status(200).json(data);
  } catch(e) {
    res.status(502).json({ error: 'Weather provider is unavailable', code: 'WEATHER_PROVIDER_UNAVAILABLE' });
  }
};
