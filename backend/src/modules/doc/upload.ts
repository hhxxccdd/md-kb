import express, { Router, Request, Response } from 'express'
import { throwBusinessError } from '../../utils/throwError'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { success } from '../../utils/response'
import { authMiddleware } from '../user/middleware'
import { ApiCode } from '../../utils/types/response'

const router: Router = express.Router()
const uploadsRoot = path.join(process.cwd(), 'src', 'uploads')

router.use(authMiddleware)

//配置存储：按照日期文件夹+唯一命名
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dateDir = new Date().toISOString().split('T')[0]
        const uploadpath = path.join(uploadsRoot, dateDir)

        fs.mkdir(uploadpath, { recursive: true }, err => cb(err, uploadpath))
    },
    filename: (req, file, cb) => {
        const uniqueName = Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(file.originalname)
        cb(null, uniqueName)
    }
})

//图片格式校验
const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
    const extName = /^\.(jpe?g|png|gif|webp)$/i.test(path.extname(file.originalname))
    const mimeType = /^image\/(jpeg|png|gif|webp)$/i.test(file.mimetype)

    if (extName && mimeType) return cb(null, true)
    // Multer 在异步解析 multipart 时调用此函数，必须通过回调传递错误。
    cb(Object.assign(new Error('仅支持 JPG/PNG/GIF/WEBP 格式图片'), {
        errorCode: 'BUSINESS', statusCode: 400, code: ApiCode.InvalidParams,
    }))
}

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter
})

//上传核心
router.post('/image', upload.single('image'), (req: Request, res: Response) => {

      if(!req.file) return throwBusinessError('上传图片不能为空')
    
      const relativePath = path.relative(uploadsRoot, req.file.path).split(path.sep).join('/')
      const origin = process.env.NODE_ENV === 'production' ? '' : `${req.protocol}://${req.get('host')}`
      const imageUrl = `${origin}/uploads/${relativePath}`
    
      success(res,{url:imageUrl})

})

export default router
