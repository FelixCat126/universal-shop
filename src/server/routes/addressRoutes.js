import express from 'express'
import AddressController from '../controllers/addressController.js'
import { authenticateToken } from '../middlewares/authMiddleware.js'
import { writeLimiter } from '../middlewares/security.js'
import { validate, idParamSchema } from '../middlewares/validate.js'

const router = express.Router()

router.use(authenticateToken)

router.get('/', AddressController.getUserAddresses)
router.post('/', writeLimiter, AddressController.createAddress)
router.get('/:id', validate({ params: idParamSchema }), AddressController.getAddressDetail)
router.put('/:id', writeLimiter, validate({ params: idParamSchema }), AddressController.updateAddress)
router.put('/:id/default', writeLimiter, validate({ params: idParamSchema }), AddressController.setDefaultAddress)
router.delete('/:id', writeLimiter, validate({ params: idParamSchema }), AddressController.deleteAddress)

export default router