import {entitlements} from './services/EntitlementService';
import { ExamWorkspaceService } from "./services/ExamWorkspaceService";
import { AdminController } from './controllers/AdminController';
import { DiscoverController } from './controllers/DiscoverController';
import { InvitationController } from './controllers/InvitationController';
import { MessageController } from './controllers/MessageController';
import { ProjectController } from './controllers/ProjectController';
import { RequestController } from './controllers/RequestController';
import { RoomController } from './controllers/RoomController';
import { SubscriptionController } from './controllers/SubscriptionController';
import { UserController } from './controllers/UserController';
import { UserSubscriptionController } from './controllers/UserSubscriptionController';
import { StarredController } from './controllers/StarredController';
import { PaymentController } from './controllers/PaymentController';

import DiscoverModel from './models/DiscoverModel';
import InvitationModel from './models/InvitationModel';
import { MessageModel } from './models/MessageModel';
import OtpModel from './models/OtpModel';
import ProjectModel from './models/ProjectModel';
import RequestModel from './models/RequestModel';
import SubscriptionModel from './models/SubscriptionModel';
import UserModel from './models/UserModel';
import RoomModel from './models/RoomModel';
import UserSubscriptionModel from './models/UserSubscriptionModel';
import StarredModel from './models/StarredModel';
import PaymentModel from './models/PaymentModel';


import { DiscoverRepository } from './repositories/DiscoverRepository';
import { InvitationRepository } from './repositories/InvitationRepository';
import { MessageRepository } from './repositories/MessageRepository';
import { OtpRepository } from './repositories/OtpRepositories';
import { ProjectRepository } from './repositories/ProjectRepositories';
import { RequestRepositories } from './repositories/RequestRepositories';
import { RoomRepositories } from './repositories/RoomRepositories';
import { SubscriptionRepository } from './repositories/SubscriptionRepository';
import { UserRepository } from './repositories/UserRepositories';
import { OnlineUserRepository } from './sockets/repositories/OnlineUserRepository';
import { UserSocketRepository } from './sockets/repositories/UserSocketRepository';
import { UserSubscriptionRepository } from './repositories/UserSubscriptionRepository';
import { StarredRepository } from './repositories/StarredRepository';
import { PaymentRepository } from './repositories/PaymentRepository';

import { DiscoverService } from './services/DiscoverService';
import { InvitationService } from './services/InvitationService';
import { MailService } from './services/MailServices';
import { MessageService } from './services/MessageService';
import { OtpService } from './services/OtpServices';
import { ProjectService } from './services/ProjectServices';
import { RequestService } from './services/RequestServices';
import { RoomServices } from './services/RoomServices';
import { SubscriptionService } from './services/SubscriptionService';
import { UserService } from './services/UserServices';
import { EditorService } from './sockets/services/EditorService';
import { RoomSocketService } from './sockets/services/RoomSocketService';
import { UserSocketService } from './sockets/services/UserSocketService';
import { UserSubscriptionService } from './services/UserSubscriptionService';
import { StarredService } from './services/StarredService';
import { PaymentService } from './services/PaymentService';
import CommentModel from './models/CommentModel';
import { CommentRepository } from './repositories/CommentRepository';
import { CommentService } from './services/CommentService';
import { CommentController } from './controllers/CommentController';
import { AdminService } from './services/AdminService';
import { SocketEventPublisher } from './sockets/SocketEventPublisher';
import { ClassroomRepository } from './repositories/ClassroomRepository';
import { ClassroomService } from './services/ClassroomService';
import { ClassroomController } from './controllers/ClassroomController';
import { ClassroomPresenceRepository } from './sockets/repositories/ClassroomPresenceRepository';
import ClassroomWorkspaceModel from './models/ClassroomWorkspaceModel';
import { ClassroomWorkspaceRepository } from './repositories/ClassroomWorkspaceRepository';
import { ClassroomMediaService } from './services/ClassroomMediaService';
import { LiveKitMediaService } from './services/LiveKitMediaService';
import { ClassroomWorkspaceService } from './services/ClassroomWorkspaceService';
import { ClassroomExecutionService } from './services/ClassroomExecutionService';
import { ClassroomWorkspaceController } from './controllers/ClassroomWorkspaceController';
import { CollaborationDocumentManager } from './sockets/CollaborationDocumentManager';
import { PistonExecutionService } from './services/PistonExecutionService';
import ClassroomMessageModel from './models/ClassroomMessageModel';
import { ClassroomMessageRepository } from './repositories/ClassroomMessageRepository';
import { ClassroomMessageService } from './services/ClassroomMessageService';
import { ClassroomExamService } from './services/ClassroomExamService';
import { ClassroomExamController } from './controllers/ClassroomExamController';



// Set up repositories
export const projectRepository = new ProjectRepository(ProjectModel)
export const userRepository = new UserRepository(UserModel)
export const requestRepository = new RequestRepositories(RequestModel)
export const otpRepository = new OtpRepository(OtpModel)
export const roomRepository = new RoomRepositories(RoomModel)
export const invitationRepository = new InvitationRepository(InvitationModel)
export const subscriptionRepository = new SubscriptionRepository(SubscriptionModel)
export const messageRepository = new MessageRepository(MessageModel)
export const discoverRepository = new DiscoverRepository(DiscoverModel)
export const onlineUserRepository = new OnlineUserRepository()
export const socketEventPublisher = new SocketEventPublisher()
export const userSocketRepository = new UserSocketRepository()
export const userSubscriptionRepository = new UserSubscriptionRepository(UserSubscriptionModel)
export const starredRepository = new StarredRepository(StarredModel)
export const paymentRepository = new PaymentRepository(PaymentModel)
export const commentRepository = new CommentRepository(CommentModel)
export const classroomRepository = new ClassroomRepository()
export const classroomPresenceRepository = new ClassroomPresenceRepository()
export const classroomWorkspaceRepository = new ClassroomWorkspaceRepository()
export const classroomMessageRepository = new ClassroomMessageRepository()
export const collaborationDocumentManager = new CollaborationDocumentManager(projectRepository)
export const pistonExecutionService = new PistonExecutionService()

// Set up services
export const userService = new UserService(userRepository, userSubscriptionRepository, subscriptionRepository, paymentRepository)
export const requestService = new RequestService(requestRepository, roomRepository)
export const mailService = new MailService()
export const otpService = new OtpService(otpRepository, mailService)
export const roomService = new RoomServices(roomRepository, projectRepository)
export const projectService = new ProjectService(projectRepository, roomRepository, subscriptionRepository, userSubscriptionRepository, roomService, discoverRepository);
export const invitationService = new InvitationService(invitationRepository, mailService, userRepository, roomRepository, userSubscriptionRepository, subscriptionRepository)
export const subscriptionService = new SubscriptionService(subscriptionRepository)
export const messageService = new MessageService(messageRepository)
export const discoverService = new DiscoverService(discoverRepository, projectRepository, userSubscriptionRepository)
export const editorService = new EditorService(onlineUserRepository, roomRepository, projectRepository)
export const roomSocketService = new RoomSocketService(roomRepository, requestService, requestRepository, userSocketRepository, userRepository, mailService, projectRepository, invitationRepository, userSubscriptionRepository, subscriptionRepository)
export const userSocketService = new UserSocketService(userSocketRepository)
export const paymentService = new PaymentService(paymentRepository)
export const userSubscriptionService = new UserSubscriptionService(userSubscriptionRepository, subscriptionRepository, mailService, userRepository, paymentService)
export const commentService = new CommentService(commentRepository)
export const classroomMediaService = new ClassroomMediaService(classroomRepository, LiveKitMediaService.fromEnv())
export const classroomWorkspaceService = new ClassroomWorkspaceService(classroomRepository, classroomWorkspaceRepository, collaborationDocumentManager, socketEventPublisher, classroomMediaService)
export const classroomMessageService = new ClassroomMessageService(classroomRepository, classroomMessageRepository, socketEventPublisher)
export const classroomExecutionService = new ClassroomExecutionService(classroomRepository, classroomWorkspaceRepository, classroomWorkspaceService, pistonExecutionService, socketEventPublisher)
export const classroomService = new ClassroomService(classroomRepository, socketEventPublisher, classroomPresenceRepository, classroomWorkspaceService, classroomMediaService, id => examWorkspaceService.reconcile(id, true), entitlements)
export const classroomExamController = new ClassroomExamController(new ClassroomExamService(classroomRepository, classroomMediaService, socketEventPublisher, undefined, undefined, id => examWorkspaceService.scheduleExam(id), undefined, entitlements))
export const starredService = new StarredService(starredRepository, discoverRepository)
export const adminService = new AdminService(discoverService, userService, roomService, projectService, paymentService)

// Set up controller
export const projectController = new ProjectController(projectService, roomService)
export const userController = new UserController(userService, otpService, mailService)
export const requestController = new RequestController(requestService)
export const roomController = new RoomController(roomService, editorService, socketEventPublisher)
export const invitationController = new InvitationController(invitationService)
export const adminController = new AdminController(userService, projectService, paymentService, userSubscriptionService, roomService, adminService, discoverService)
export const subscriptionController = new SubscriptionController(subscriptionService)
export const messageController = new MessageController(messageService)
export const discoverController = new DiscoverController(discoverService)
export const userSubscriptionController = new UserSubscriptionController(userSubscriptionService)
export const starredController = new StarredController(starredService)
export const paymentController = new PaymentController(paymentService)
export const commentController = new CommentController(commentService)
export const classroomController = new ClassroomController(classroomService)
export const classroomWorkspaceController = new ClassroomWorkspaceController(classroomWorkspaceService, classroomExecutionService, classroomMessageService)
export const adminContoller = new AdminController(userService,projectService,paymentService,userSubscriptionService,roomService,adminService, discoverService)


export const examWorkspaceService = new ExamWorkspaceService(LiveKitMediaService.fromEnv(), pistonExecutionService, undefined, socketEventPublisher)