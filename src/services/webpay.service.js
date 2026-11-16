const {
    WebpayPlus,
    Options,
    IntegrationApiKeys,
    IntegrationCommerceCodes,
    Environment
  } = require('transbank-sdk');
  
  const transaction = new WebpayPlus.Transaction(
    new Options(
      IntegrationCommerceCodes.WEBPAY_PLUS,
      IntegrationApiKeys.WEBPAY,
      Environment.Integration
    )
  );
  
  const crearTransaccion = async (
    buyOrder,
    sessionId,
    amount,
    returnUrl
  ) => {
    return transaction.create(
      buyOrder,
      sessionId,
      amount,
      returnUrl
    );
  };
  
  const confirmarTransaccion = async (token) => {
    return transaction.commit(token);
  };
  
  const consultarTransaccion = (token) => {
    return transaction.status(token);
  };
  module.exports = {
    crearTransaccion,
    confirmarTransaccion,
    consultarTransaccion
  };
  